"""Public web page endpoints (HTML rendering)."""

import asyncio
import datetime
import html
import logging
import re
import time
from typing import Any
from uuid import UUID

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Form,
    HTTPException,
    Path,
    Request,
    status,
)
from fastapi.responses import (
    HTMLResponse,
    PlainTextResponse,
    RedirectResponse,
    Response,
)

from app.api.utils import get_flag_emoji
from app.core.analytics import log_landing_viewed, log_list_viewed, log_trip_viewed
from app.core.blog import get_registry
from app.core.config import get_settings
from app.core.http_client import get_http_client
from app.core.kml import KML_MEDIA_TYPE, Placemark, build_kml
from app.core.map_tools import MAP_TOOLS, TOOLS_PATH
from app.core.media import (
    AVATAR_WIDTH,
    ENTRY_IMAGE_WIDTH,
    HERO_COVER_WIDTH,
    build_media_url,
    extract_media_urls,
    media_url,
    resize_stored_url,
)
from app.core.quiz_image import card_etag, decode_card_photo, render_challenge_card
from app.core.seo import (
    LANDING_FAQS,
    LANDING_GUIDE_SLUGS,
    LLMS_TXT_SLUGS,
    build_landing_seo,
    build_landing_structured_data,
    build_list_seo,
    build_share_structured_data,
    build_static_page_seo,
    build_trip_seo,
    seo_context,
    share_text_is_indexable,
)
from app.core.share_view import CATEGORY_STYLES, build_share_view_model, category_style
from app.core.urls import (
    google_maps_place_url,
    safe_external_url,
    safe_google_photo_url,
)
from app.db.session import SupabaseClient, get_supabase_client
from app.main import limiter, templates
from app.schemas.lists import PublicListEntry, PublicListView
from app.schemas.public import PublicTripEntry, PublicTripView
from app.schemas.share import ShareAuthor, ShareView
from app.services.affiliate_links import (
    build_redirect_url,
    get_or_create_link_for_entry,
)
from app.services.email import cancel_scheduled_emails, send_contact_email
from app.services.quiz_funnel import record_quiz_funnel_event
from app.services.quiz_lookup import fetch_shared_quiz_by_slug
from app.services.turnstile import verify_turnstile_token

logger = logging.getLogger(__name__)


def get_current_year() -> int:
    """Get current year for template footer."""
    return datetime.datetime.now(datetime.UTC).year


def share_is_indexable(share: ShareView) -> bool:
    """False for stub lists and trips that should not be search results."""
    parts: list[str | None] = [share.title, share.subtitle, share.country_name]
    for entry in share.entries:
        parts.extend([entry.title, entry.note, entry.place_name])
    return share_text_is_indexable(*parts)


router = APIRouter(tags=["public"])

# How many entries a public list surfaces. Shared by the page and the KML export
# so the download can never be a silent subset of what the visitor just saw --
# the two are separate queries against separate caches, and only a shared
# constant keeps them honest. Public *trips* are capped on neither surface.
PUBLIC_LIST_ENTRY_LIMIT = 50


async def _generate_entry_redirect_url(
    entry_id: str,
    destination_url: str | None,
    trip_id: str | None,
    source: str,
) -> str | None:
    """Generate a signed redirect URL for an entry.

    Creates an outbound_link if needed, then builds signed redirect URL.
    Returns None if no valid destination URL.

    Args:
        entry_id: UUID of the entry
        destination_url: The destination URL (entry.link or Google Maps fallback)
        trip_id: Optional trip UUID for analytics context
        source: Click source ("list_share" or "trip_share")

    Returns:
        Signed redirect URL, or None if no destination URL provided
    """
    if not destination_url:
        return None

    try:
        link = await get_or_create_link_for_entry(entry_id, destination_url)
        base_url = get_settings().base_url

        return build_redirect_url(
            base_url=base_url,
            link_id=str(link.id),
            trip_id=trip_id,
            entry_id=entry_id,
            source=source,
        )
    except Exception as e:
        # Log but don't fail - graceful degradation to original URL
        logger.warning(f"Failed to generate redirect URL for entry {entry_id}: {e}")
        return None


def _entry_place(entry: dict[str, Any]) -> dict[str, Any]:
    """Read an entry row's embedded `place` as a dict.

    PostgREST returns an embedded relationship as an object or as a
    single-element array depending on how it resolves the foreign key, and both
    shapes reach us. Missing, null and empty-array all mean "no place", which
    callers handle by `.get()`ing their way to `None` -- so an empty dict is the
    right answer rather than `None`.
    """
    place = entry.get("place")
    if isinstance(place, list):
        return place[0] if place else {}
    return place or {}


def _extract_place_photo_url(place: dict[str, Any] | list | None) -> str | None:
    """Pull google_photo_url out of place.extra_data if present and validate it.

    Uses safe_google_photo_url() to validate URLs against a whitelist of
    known Google photo-serving domains for SSRF protection.
    """
    if not place:
        return None
    # PostgREST may return place as array or dict depending on relationship type
    if isinstance(place, list):
        place = place[0] if place else None
    if not isinstance(place, dict):
        return None
    extra_data = place.get("extra_data")
    if not isinstance(extra_data, dict):
        return None
    photo_url = extra_data.get("google_photo_url")
    if not isinstance(photo_url, str) or not photo_url:
        return None
    # Validate URL with Google domain whitelist for SSRF protection
    return safe_google_photo_url(photo_url)


def _avatar_url(stored: str | None) -> str | None:
    """Resolve `user_profile.avatar_url` to something an `<img src>` can use.

    The column holds whatever `handle_new_user()` copied out of the OAuth
    metadata -- in practice an absolute, Google-hosted URL
    (`lh3.googleusercontent.com/...`), which is already avatar-sized and is
    *not* an object in our storage bucket. Pushing that through the storage
    render endpoint would yield a 404, so absolute URLs pass through unchanged.

    The column is a bare TEXT, though, and an in-app avatar upload would write a
    bucket-relative path instead. That form is resized to `AVATAR_WIDTH` (R13:
    never serve an image bigger than it is displayed at).

    Anything that is neither -- a `javascript:` payload, say -- yields None, and
    the byline falls back to the name alone.
    """
    if not stored:
        return None

    candidate = stored.strip()
    if not candidate:
        return None

    # Anything carrying a scheme is treated as absolute and must survive
    # `safe_external_url` (http/https only). Checking for *any* ":" -- not just
    # "://" -- is what keeps `javascript:alert(1)` out of the storage-path
    # branch, where it would otherwise be pasted into a render URL.
    if ":" in candidate:
        return safe_external_url(candidate)

    return media_url(candidate.lstrip("/"), width=AVATAR_WIDTH)


async def _fetch_share_author(db: SupabaseClient, owner_id: str) -> ShareAuthor | None:
    """Byline data for the owner of a shared list or trip.

    R7: "Shared by Maya - 31 countries visited". Two cheap indexed lookups --
    the profile row, and the owner's visited countries (which
    `idx_user_countries_user_status` covers) -- issued concurrently, so the
    byline costs one round-trip of latency rather than two.

    The byline is social proof, not content: a page whose owner has no profile
    row, or whose author fetch fails outright, renders *without* a byline rather
    than 500-ing. The share pages are the app's primary growth surface, and a
    missing name is survivable in a way a missing page is not. Returns None in
    both cases.
    """
    if not owner_id:
        return None

    try:
        profiles, visited = await asyncio.gather(
            db.get(
                "user_profile",
                {
                    "user_id": f"eq.{owner_id}",
                    "select": "display_name, avatar_url",
                    "limit": 1,
                },
            ),
            db.get(
                "user_countries",
                {
                    "user_id": f"eq.{owner_id}",
                    "status": "eq.visited",
                    "select": "id",
                },
            ),
        )
    except Exception as e:
        # Degrade to no byline rather than taking the whole page down.
        logger.warning("Failed to fetch share byline for owner %s: %s", owner_id, e)
        return None

    if not profiles:
        return None

    profile = profiles[0]
    display_name = (profile.get("display_name") or "").strip()
    if not display_name:
        return None

    return ShareAuthor(
        display_name=display_name,
        avatar_url=_avatar_url(profile.get("avatar_url")),
        # 0 is a legitimate value (a brand-new owner); the template omits the
        # clause rather than rendering "0 countries visited".
        country_count=len(visited),
    )


@router.get("/", response_class=HTMLResponse)
@limiter.limit("60/minute")
async def landing_page(request: Request) -> HTMLResponse:
    """Render the public landing page."""
    settings = get_settings()
    log_landing_viewed()

    seo = build_landing_seo(settings.base_url)
    registry = get_registry()
    guide_posts = [registry.by_slug[slug] for slug in LANDING_GUIDE_SLUGS]

    response = templates.TemplateResponse(
        request=request,
        name="landing.html",
        context={
            "app_store_url": settings.app_store_url,
            "google_analytics_id": settings.google_analytics_id,
            **seo_context(seo),
            "has_hero": True,
            "current_year": get_current_year(),
            "faqs": LANDING_FAQS,
            "guide_posts": guide_posts,
            "structured_data": build_landing_structured_data(
                settings.base_url, settings.app_store_url
            ),
        },
    )
    response.headers["Cache-Control"] = "public, max-age=3600"
    return response


@router.get("/l/{slug}", response_class=HTMLResponse)
@limiter.limit("60/minute")
async def view_public_list(
    request: Request,
    slug: str = Path(..., min_length=1, max_length=100, pattern=r"^[a-z0-9-]+$"),
) -> HTMLResponse:
    """Render a public list page by slug."""
    settings = get_settings()
    db = get_supabase_client()

    # Fetch list by slug (all lists are public)
    lists = await db.get(
        "list",
        {
            "slug": f"eq.{slug}",
            "deleted_at": "is.null",
            "select": "*, trip:trip_id(name, cover_image_url, country:country_id(name, code))",
        },
    )

    if not lists:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="List not found",
        )

    lst = lists[0]
    log_list_viewed(slug)

    # Fetch entries with details including media
    entry_rows = await db.get(
        "list_entries",
        {
            "list_id": f"eq.{lst['id']}",
            "select": "*, entry:entry_id(id, title, type, notes, link, place:place(place_name, address, google_place_id, lat, lng, extra_data), media_files(file_path, thumbnail_path, status))",
            "order": "position.asc",
            "limit": PUBLIC_LIST_ENTRY_LIMIT,
        },
    )

    # Get trip_id for redirect URLs (if list is associated with a trip)
    trip_id = lst.get("trip_id")

    entries: list[PublicListEntry] = []
    for row in entry_rows:
        entry = row.get("entry", {})
        if entry:
            place = _entry_place(entry)
            entry_id = entry.get("id")

            # Build destination URL: the entry's own link wins, else Google Maps.
            entry_link = entry.get("link")
            lat = place.get("lat")
            lng = place.get("lng")
            google_place_id = place.get("google_place_id")

            destination_url = entry_link or google_maps_place_url(
                lat, lng, google_place_id
            )

            # Generate signed redirect URL for affiliate tracking
            redirect_url = await _generate_entry_redirect_url(
                entry_id=str(entry_id),
                destination_url=destination_url,
                trip_id=str(trip_id) if trip_id else None,
                source="list_share",
            )

            entries.append(
                PublicListEntry(
                    id=entry_id,
                    title=entry.get("title"),
                    type=entry.get("type"),
                    notes=entry.get("notes"),
                    link=entry_link,
                    place_name=place.get("place_name"),
                    address=place.get("address"),
                    google_place_id=google_place_id,
                    latitude=lat,
                    longitude=lng,
                    media_urls=extract_media_urls(
                        entry.get("media_files"), width=ENTRY_IMAGE_WIDTH
                    ),
                    place_photo_url=_extract_place_photo_url(place),
                    redirect_url=redirect_url,
                )
            )

    trip = lst.get("trip", {}) or {}
    country = trip.get("country", {}) or {}

    list_view = PublicListView(
        id=lst["id"],
        name=lst["name"],
        slug=lst["slug"],
        description=lst.get("description"),
        trip_name=trip.get("name"),
        country_name=country.get("name"),
        country_flag=get_flag_emoji(country.get("code")),
        cover_image_url=trip.get("cover_image_url"),
        created_at=lst["created_at"],
        entries=entries,
    )

    seo = build_list_seo(
        list_name=list_view.name,
        list_slug=list_view.slug,
        description=list_view.description,
        country_name=list_view.country_name,
        base_url=settings.base_url,
        # The OG image keeps the full-size original: social scrapers want the
        # source, and only the on-page hero is bound by the display size.
        cover_image_url=list_view.cover_image_url,
    )

    author = await _fetch_share_author(db, lst.get("owner_id"))
    share = build_share_view_model(list_view, author=author)
    share.cover_image_url = resize_stored_url(
        share.cover_image_url, width=HERO_COVER_WIDTH
    )
    indexable = share_is_indexable(share)

    response = templates.TemplateResponse(
        request=request,
        name="list_public.html",
        context={
            "list": list_view,
            "share": share,
            "author": author,
            "structured_data": build_share_structured_data(
                share, seo.canonical_url, settings.base_url
            ),
            "google_maps_browser_api_key": settings.google_maps_browser_api_key,
            "google_maps_map_id": settings.google_maps_map_id,
            "map_download_url": request.url_for(
                "download_list_kml", slug=list_view.slug
            ),
            "app_store_url": settings.app_store_url,
            "google_analytics_id": settings.google_analytics_id,
            **seo_context(seo),
            "has_hero": True,
            "noindex": not indexable,
            "current_year": get_current_year(),
        },
    )
    response.headers["Cache-Control"] = "public, max-age=300, stale-while-revalidate=60"
    if not indexable:
        response.headers["X-Robots-Tag"] = "noindex, follow"
    return response


@router.get("/t/{slug}", response_class=HTMLResponse)
@limiter.limit("60/minute")
async def view_public_trip(
    request: Request,
    slug: str = Path(..., min_length=1, max_length=100, pattern=r"^[a-z0-9-]+$"),
) -> HTMLResponse:
    """Render a public trip page by share slug."""
    settings = get_settings()
    db = get_supabase_client()

    # Fetch trip by share_slug
    trips = await db.get(
        "trip",
        {
            "share_slug": f"eq.{slug}",
            "deleted_at": "is.null",
            "select": "*, country:country_id(name, code)",
        },
    )

    if not trips:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Trip not found",
        )

    trip = trips[0]
    log_trip_viewed(slug)

    # Fetch entries with details including media and link/place data for redirects
    entry_rows = await db.get(
        "entry",
        {
            "trip_id": f"eq.{trip['id']}",
            "deleted_at": "is.null",
            "select": "id, title, type, notes, link, place:place(place_name, address, google_place_id, lat, lng, extra_data), media_files(file_path, thumbnail_path, status)",
            "order": "created_at.desc",
        },
    )

    trip_id = trip["id"]

    entries: list[PublicTripEntry] = []
    for entry in entry_rows:
        place = _entry_place(entry)
        entry_id = entry.get("id")

        # Build destination URL: the entry's own link wins, else Google Maps.
        entry_link = entry.get("link")
        lat = place.get("lat")
        lng = place.get("lng")
        google_place_id = place.get("google_place_id")

        destination_url = entry_link or google_maps_place_url(lat, lng, google_place_id)

        # Generate signed redirect URL for affiliate tracking
        redirect_url = await _generate_entry_redirect_url(
            entry_id=str(entry_id),
            destination_url=destination_url,
            trip_id=str(trip_id),
            source="trip_share",
        )

        entries.append(
            PublicTripEntry(
                id=entry_id,
                type=entry.get("type"),
                title=entry.get("title"),
                notes=entry.get("notes"),
                place_name=place.get("place_name"),
                address=place.get("address"),
                google_place_id=google_place_id,
                latitude=lat,
                longitude=lng,
                media_urls=extract_media_urls(
                    entry.get("media_files"), width=ENTRY_IMAGE_WIDTH
                ),
                place_photo_url=_extract_place_photo_url(place),
                redirect_url=redirect_url,
            )
        )

    country = trip.get("country", {}) or {}

    trip_view = PublicTripView(
        id=trip["id"],
        name=trip["name"],
        share_slug=trip["share_slug"],
        country_name=country.get("name", ""),
        country_code=country.get("code", ""),
        cover_image_url=trip.get("cover_image_url"),
        date_range=trip.get("date_range"),
        created_at=trip["created_at"],
        entries=entries,
    )

    seo = build_trip_seo(
        trip_name=trip_view.name,
        share_slug=trip_view.share_slug,
        country_name=trip_view.country_name,
        base_url=settings.base_url,
        cover_image_url=trip_view.cover_image_url,
    )

    author = await _fetch_share_author(db, trip.get("user_id"))
    share = build_share_view_model(trip_view, author=author)
    share.cover_image_url = resize_stored_url(
        share.cover_image_url, width=HERO_COVER_WIDTH
    )
    indexable = share_is_indexable(share)

    response = templates.TemplateResponse(
        request=request,
        name="trip_public.html",
        context={
            "trip": trip_view,
            "share": share,
            "author": author,
            "structured_data": build_share_structured_data(
                share, seo.canonical_url, settings.base_url
            ),
            "google_maps_browser_api_key": settings.google_maps_browser_api_key,
            "google_maps_map_id": settings.google_maps_map_id,
            "map_download_url": request.url_for(
                "download_trip_kml", slug=trip_view.share_slug
            ),
            "app_store_url": settings.app_store_url,
            "google_analytics_id": settings.google_analytics_id,
            **seo_context(seo),
            "has_hero": True,
            "noindex": not indexable,
            "current_year": get_current_year(),
        },
    )
    response.headers["Cache-Control"] = "public, max-age=300, stale-while-revalidate=60"
    if not indexable:
        response.headers["X-Robots-Tag"] = "noindex, follow"
    return response


# ============================================================================
# KML export
#
# The honest ceiling on "put this collection in my Google Maps": no API can
# write to a visitor's saved places, but Google My Maps imports KML, so we hand
# them a file. Deliberately much cheaper than the page it hangs off -- a lean
# select, no media, no author lookup, and crucially no affiliate redirect rows,
# which the pages create one serial insert at a time.
# ============================================================================

KML_ENTRY_SELECT = (
    "title, type, notes, place:place(place_name, address, google_place_id, lat, lng)"
)


def _kml_placemarks(entry_rows: list[dict[str, Any]]) -> list[Placemark]:
    """Turn entry rows into placemarks, grouped in canonical category order.

    Entries with no coordinates are dropped: a KML placemark without a point is
    meaningless to My Maps. Ordinals follow the feed's numbering *before* that
    drop, so a downloaded pin's number matches the page it came from.
    """
    placemarks: list[Placemark] = []

    for ordinal, row in enumerate(entry_rows, start=1):
        place = _entry_place(row)

        lat = place.get("lat")
        lng = place.get("lng")
        if lat is None or lng is None:
            continue

        style = category_style(row.get("type"))
        maps_url = google_maps_place_url(lat, lng, place.get("google_place_id"))

        placemarks.append(
            Placemark(
                name=f"{ordinal:02d}. {row.get('title') or 'Untitled'}",
                latitude=lat,
                longitude=lng,
                category=style.label,
                description_lines=[
                    place.get("place_name") or "",
                    place.get("address") or "",
                    row.get("notes") or "",
                    maps_url or "",
                ],
            )
        )

    # Canonical category order, then feed order within a category, so My Maps'
    # layer list reads the same way the legend does.
    order = {style.label: index for index, style in enumerate(CATEGORY_STYLES.values())}
    placemarks.sort(key=lambda mark: order.get(mark.category, len(order)))
    return placemarks


def _kml_response(
    *,
    document_name: str,
    description: str | None,
    slug: str,
    placemarks: list[Placemark],
) -> Response:
    """Serve a KML document as a download."""
    body = build_kml(
        document_name=document_name,
        document_description=description,
        placemarks=placemarks,
    )
    return Response(
        content=body,
        media_type=KML_MEDIA_TYPE,
        headers={
            # The slug is already constrained to [a-z0-9-], so it is safe to
            # interpolate into the header without quoting games.
            "Content-Disposition": f'attachment; filename="{slug}.kml"',
            "Cache-Control": "public, max-age=300",
        },
    )


@router.get("/l/{slug}/map.kml", name="download_list_kml")
@limiter.limit("60/minute")
async def download_list_kml(
    request: Request,
    slug: str = Path(..., min_length=1, max_length=100, pattern=r"^[a-z0-9-]+$"),
) -> Response:
    """Export a public list's places as KML for Google My Maps."""
    db = get_supabase_client()

    lists = await db.get(
        "list",
        {
            "slug": f"eq.{slug}",
            "deleted_at": "is.null",
            "select": "id, name, description",
        },
    )
    if not lists:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="List not found",
        )

    lst = lists[0]
    entry_rows = await db.get(
        "list_entries",
        {
            "list_id": f"eq.{lst['id']}",
            "select": f"entry:entry_id({KML_ENTRY_SELECT})",
            "order": "position.asc",
            # Same limit the list page applies, so the file and the page agree.
            "limit": PUBLIC_LIST_ENTRY_LIMIT,
        },
    )

    entries = [row["entry"] for row in entry_rows if row.get("entry")]
    return _kml_response(
        document_name=lst["name"],
        description=lst.get("description"),
        slug=slug,
        placemarks=_kml_placemarks(entries),
    )


@router.get("/t/{slug}/map.kml", name="download_trip_kml")
@limiter.limit("60/minute")
async def download_trip_kml(
    request: Request,
    slug: str = Path(..., min_length=1, max_length=100, pattern=r"^[a-z0-9-]+$"),
) -> Response:
    """Export a public trip's places as KML for Google My Maps."""
    db = get_supabase_client()

    trips = await db.get(
        "trip",
        {
            "share_slug": f"eq.{slug}",
            "deleted_at": "is.null",
            "select": "id, name",
        },
    )
    if not trips:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Trip not found",
        )

    trip = trips[0]
    entry_rows = await db.get(
        "entry",
        {
            "trip_id": f"eq.{trip['id']}",
            "deleted_at": "is.null",
            "select": KML_ENTRY_SELECT,
            "order": "created_at.desc",
            # Deliberately unlimited, mirroring the trip page's own query. The
            # page renders every entry under a heading that reads "All N places,
            # mapped"; a capped export sitting under that claim would hand a
            # visitor a silent subset of what they were just promised.
        },
    )

    return _kml_response(
        document_name=trip["name"],
        description=None,
        slug=slug,
        placemarks=_kml_placemarks(entry_rows),
    )


# ============================================================================
# Playable quiz page (R9/R10/R12/R13)
#
# The anonymous play surface for a shared travel photo quiz. Three invariants:
#
# * The slug resolves UNCACHED on every request -- revocation must gate serving
#   the moment it commits, so there is no in-process slug cache and 200s carry
#   at most a 60s shared-cache TTL (KTD5: quiz photos have a 60s object TTL;
#   the page must never outlive its own images).
# * Ground truth (correct_index) never reaches the page. The JSON island carries only what the player may see: image URLs and
#   the four options per question. Grading happens server-side (the
#   /q/{slug}/* JSON routes in app/api/public_quiz.py).
# * Every /q/ response -- 200, 404, and the revoked "gone" page -- is noindex
#   via BOTH the meta robots tag and the X-Robots-Tag header, and /q/ URLs are
#   never emitted into sitemap.xml. robots.txt deliberately does NOT Disallow
#   /q/: a Disallow line would advertise the URL space while also blocking
#   crawlers from ever *seeing* the noindex.
# ============================================================================


def _quiz_unavailable_response(request: Request, status_code: int) -> HTMLResponse:
    """The content-free unavailable/gone page (AE5).

    Served for unknown slugs, pre-share states, and revoked quizzes -- all
    404, so a revoked slug is indistinguishable from one that never existed.
    Renders no photos, no names, no scores -- just the message and the
    install CTA -- and is never cached: a revocation must not live on in any
    shared cache.
    """
    settings = get_settings()
    response = templates.TemplateResponse(
        request=request,
        name="quiz.html",
        context={
            "mode": "gone",
            "app_store_url": settings.app_store_url,
            "google_analytics_id": settings.google_analytics_id,
            "current_year": get_current_year(),
            "page_title": "Challenge unavailable - Atlasi",
            "og_title": "This challenge is no longer available",
            "og_description": "The link may have been revoked by its owner.",
        },
        status_code=status_code,
    )
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Robots-Tag"] = "noindex"
    return response


async def _fetch_quiz_owner_name(db: SupabaseClient, owner_id: str) -> str | None:
    """The quiz owner's display name, or None.

    Like the share byline, this is framing rather than content: a missing
    profile (or a failed lookup) degrades to an anonymous challenge instead of
    taking the page down.
    """
    if not owner_id:
        return None
    try:
        profiles = await db.get(
            "user_profile",
            {
                "user_id": f"eq.{owner_id}",
                "select": "display_name",
                "limit": 1,
            },
        )
    except Exception as e:
        logger.warning("Failed to fetch quiz owner name for %s: %s", owner_id, e)
        return None
    if not profiles:
        return None
    return (profiles[0].get("display_name") or "").strip() or None


@router.get("/q/{slug}", response_class=HTMLResponse)
@limiter.limit("60/minute")
async def view_quiz_page(
    request: Request,
    background_tasks: BackgroundTasks,
    slug: str = Path(..., min_length=1, max_length=100, pattern=r"^[a-z0-9-]+$"),
) -> HTMLResponse:
    """Render the playable quiz page for a shared quiz slug (R9, R10)."""
    settings = get_settings()
    db = get_supabase_client()  # service role: quiz tables are backend-only

    # Only 'shared' serves: unknown, pre-share, and revoked slugs are
    # indistinguishable 404s.
    quiz = await fetch_shared_quiz_by_slug(db, slug)
    if quiz is None:
        return _quiz_unavailable_response(request, status.HTTP_404_NOT_FOUND)

    # Funnel: one page_view per render (reloads count; 404s never do).
    # Best-effort analytics, recorded off the response path.
    background_tasks.add_task(
        record_quiz_funnel_event, db, quiz["id"], "page_view", slug
    )

    question_rows, owner_name = await asyncio.gather(
        db.get(
            "quiz_question",
            {
                "quiz_id": f"eq.{quiz['id']}",
                "select": "id,position,storage_path,options",
                "order": "position.asc",
            },
        ),
        _fetch_quiz_owner_name(db, quiz.get("owner_id")),
    )

    # Everything the game JS needs, and NOTHING it must not have. The
    # score-to-beat pair is exposed as {score, total} -- deliberately not
    # {correct, total} -- so no key named "correct" ever appears in the page.
    questions = [
        {
            "id": str(q["id"]),
            "position": q["position"],
            "image_url": build_media_url(q["storage_path"]),
            "options": list(q["options"]),
        }
        for q in sorted(question_rows, key=lambda r: r["position"])
    ]
    score_to_beat = None
    if quiz.get("score_to_beat_correct") is not None:
        score_to_beat = {
            "score": quiz["score_to_beat_correct"],
            "total": quiz["score_to_beat_total"],
        }
    quiz_payload = {
        "slug": slug,
        "owner_name": owner_name,
        "score_to_beat": score_to_beat,
        "question_count": len(questions),
        "questions": questions,
    }

    challenger = owner_name or "A friend"
    og_title = f"Can you beat {challenger}'s Guess Where challenge?"
    og_description = f"Guess the country in {len(questions)} travel photos."
    if score_to_beat:
        og_description += (
            f" The score to beat: {score_to_beat['score']}/{score_to_beat['total']}."
        )

    response = templates.TemplateResponse(
        request=request,
        name="quiz.html",
        context={
            "mode": "play",
            "owner_name": owner_name,
            "score_to_beat": score_to_beat,
            "question_count": len(questions),
            "quiz_payload": quiz_payload,
            "app_store_url": settings.app_store_url,
            "google_analytics_id": settings.google_analytics_id,
            "current_year": get_current_year(),
            "page_title": f"{challenger}'s Guess Where challenge - Atlasi",
            "og_title": og_title,
            "og_description": og_description,
            # R13: the unfurl card image route ships in a later unit; the meta
            # tags point at its stable URL now.
            "og_image": f"{settings.base_url}/q/{slug}/card.png",
            "og_url": f"{settings.base_url}/q/{slug}",
        },
    )
    # KTD5: never cache the page longer than its photos' 60s object TTL.
    response.headers["Cache-Control"] = "public, max-age=60"
    response.headers["X-Robots-Tag"] = "noindex"
    return response


def _etag_matches(if_none_match: str | None, etag: str) -> bool:
    """Whether an If-None-Match header matches a strong ETag.

    Handles the comma-separated list form, weak validators (W/ prefix -- a
    weak match suffices for a cache revalidation GET), and the `*` wildcard.
    """
    if not if_none_match:
        return False
    if if_none_match.strip() == "*":
        return True
    candidates = {
        value.strip().removeprefix("W/") for value in if_none_match.split(",")
    }
    return etag in candidates


# How long the card route will wait on storage for the challenge photo. A miss
# is not worth a slow unfurl: past this, the type-only fallback ships instead.
_CARD_PHOTO_TIMEOUT_SECONDS = 2.5

# Byte cap on the challenge photo. Uploads go direct-to-storage with no
# content validation and this route is unauthenticated, so an oversized
# object must fall back to the type-only card, not get buffered and handed
# to Pillow. Enforced on both the declared Content-Length and the actual
# body (a missing or lying header must not bypass the cap).
_CARD_PHOTO_MAX_BYTES = 10 * 1024 * 1024


async def _fetch_quiz_card_questions(
    db: SupabaseClient, quiz_id: str
) -> list[dict[str, Any]]:
    """The quiz's question rows, or [] on any lookup failure.

    Like the owner-name lookup, this is best-effort framing: a failed query
    degrades the card to the type-only fallback instead of taking it down.
    """
    try:
        return await db.get(
            "quiz_question",
            {
                "quiz_id": f"eq.{quiz_id}",
                "select": "position,storage_path,options",
                "order": "position.asc",
            },
        )
    except Exception as e:
        logger.warning("Failed to fetch card questions for quiz %s: %s", quiz_id, e)
        return []


async def _fetch_card_photo(storage_path: str) -> bytes | None:
    """The challenge photo's bytes from public storage, or None.

    Best-effort with a short timeout: any failure (network, non-200, empty
    body, over the byte cap) returns None so the caller falls back to the
    type-only render -- this path must never let the card route 500.
    """
    url = build_media_url(storage_path)
    if not url:
        return None
    try:
        response = await get_http_client().get(url, timeout=_CARD_PHOTO_TIMEOUT_SECONDS)
        if response.status_code != 200 or not response.content:
            return None
        declared = response.headers.get("content-length", "")
        if declared.isdigit() and int(declared) > _CARD_PHOTO_MAX_BYTES:
            return None
        if len(response.content) > _CARD_PHOTO_MAX_BYTES:
            return None
        return response.content
    except Exception as e:
        logger.warning("Failed to fetch card photo %s: %s", storage_path, e)
        return None


@router.get("/q/{slug}/card.png")
@limiter.limit("30/minute")
async def view_quiz_card_image(
    request: Request,
    slug: str = Path(..., min_length=1, max_length=100, pattern=r"^[a-z0-9-]+$"),
) -> Response:
    """The unfurl challenge-card PNG for a shared quiz (R13).

    A 1200x630 poster: the LAST question's photo full-bleed under a navy
    scrim, with the owner's challenge framing on top. Shipping a real user
    photo here is a deliberate decision (2026-08-17) that REVERSED the
    earlier KTD11 rule ("share assets never carry user photos"); the accepted
    tradeoff is that unfurl CDNs cache images indefinitely, so the photo can
    outlive revocation there -- the route itself still 404s once revoked.

    The LAST question's photo is chosen on purpose, never photo 1: the web
    intro blurs photo 1 as a mystery, and a crisp photo 1 in link previews
    would spoil question 1.

    The photo fetch is best-effort with a short timeout; ANY failure (fetch
    error, timeout, undecodable bytes, a quiz with no questions) falls back
    to the fully synthetic type-only card. This route never 500s on imagery.

    Ordering matters: the slug resolves UNCACHED and revocation 404s BEFORE
    any conditional/ETag handling, so a validator cached pre-revoke can never
    turn into a 304 that resurrects the card. The ETag covers the full
    rendered tuple (quiz id, owner name, score-to-beat, question count,
    chosen photo storage path) and nothing else -- query parameters are
    ignored entirely. A degraded fallback (the quiz HAS a photo but this
    request could not fetch/decode it) ships without that ETag and as
    no-cache, so no revalidating cache can pin the type-only card in place
    of the photo card.

    Rate limited at 30/minute -- deliberately stricter than the page's
    60/minute, since each miss is a Pillow render plus a storage fetch.
    """
    db = get_supabase_client()  # service role: quiz tables are backend-only

    # Mirrors the page route: only 'shared' serves; unknown, pre-share, and
    # revoked slugs are indistinguishable no-store 404s.
    quiz = await fetch_shared_quiz_by_slug(db, slug)
    if quiz is None:
        return Response(
            status_code=status.HTTP_404_NOT_FOUND,
            headers={"Cache-Control": "no-store", "X-Robots-Tag": "noindex"},
        )

    question_rows, owner_name = await asyncio.gather(
        _fetch_quiz_card_questions(db, quiz["id"]),
        _fetch_quiz_owner_name(db, quiz.get("owner_id")),
    )
    score_correct = quiz.get("score_to_beat_correct")
    score_total = quiz.get("score_to_beat_total")

    # The LAST question's photo (see the docstring: photo 1 stays a mystery).
    last_question = max(question_rows, key=lambda r: r["position"], default=None)
    storage_path = (last_question or {}).get("storage_path") or None
    question_count = len(question_rows) or None
    choice_count = len((last_question or {}).get("options") or []) or None

    etag = card_etag(
        quiz["id"], owner_name, score_correct, score_total, question_count, storage_path
    )
    headers = {
        "ETag": etag,
        # Modest: revocation still wins within a minute everywhere except the
        # unfurl CDNs, which cache indefinitely. With KTD11 reversed
        # (2026-08-17) the photo on this card is accepted to persist there
        # past revocation; the route itself still 404s immediately.
        "Cache-Control": "public, max-age=60",
        "X-Robots-Tag": "noindex",
    }
    if _etag_matches(request.headers.get("if-none-match"), etag):
        return Response(status_code=status.HTTP_304_NOT_MODIFIED, headers=headers)

    # Fetched after the conditional so a revalidation never pays for storage
    # (correct because a response that carried this ETag was never degraded).
    photo_bytes = await _fetch_card_photo(storage_path) if storage_path else None
    photo_image = decode_card_photo(photo_bytes) if photo_bytes else None
    if storage_path and photo_image is None:
        # Degraded render: the quiz has a photo but it could not be fetched
        # or decoded this time. It must NOT ship under the photo ETag or any
        # freshness -- a revalidating cache holding it would otherwise 304
        # the type-only card into freshness forever without the fetch ever
        # being retried. No validator plus no-cache means the degraded body
        # can never satisfy a future If-None-Match and is refetched on the
        # next request. (When storage_path is absent entirely, the type-only
        # card IS the correct stable render and keeps the headers above.)
        headers = {"Cache-Control": "no-cache", "X-Robots-Tag": "noindex"}

    png = render_challenge_card(
        owner_name,
        score_correct,
        score_total,
        question_count=question_count,
        choice_count=choice_count,
        photo=photo_image,
    )
    return Response(content=png, media_type="image/png", headers=headers)


@router.get("/q/{slug}/install")
@limiter.limit("30/minute")
async def quiz_install_redirect(
    request: Request,
    background_tasks: BackgroundTasks,
    slug: str = Path(..., min_length=1, max_length=100, pattern=r"^[a-z0-9-]+$"),
) -> Response:
    """Logged App Store redirect for the quiz install CTA (R12/R16).

    The results-page CTA points here instead of straight at the store, so
    each tap lands in the per-quiz funnel before the 302 hands the visitor
    to Apple (KTD10: no universal links, no attribution SDK -- the tap IS
    the funnel proxy). Mirrors the page route's gating: only 'shared'
    serves, and unknown/pre-share/revoked slugs get the indistinguishable
    404 gone page rather than a redirect -- a revoked quiz must not keep
    functioning as a store link, and an unlogged redirect would poison the
    tap counts anyway. The 302 is no-store: a cached redirect loses taps.
    """
    settings = get_settings()
    db = get_supabase_client()  # service role: quiz tables are backend-only

    quiz = await fetch_shared_quiz_by_slug(db, slug)
    if quiz is None:
        return _quiz_unavailable_response(request, status.HTTP_404_NOT_FOUND)

    # Best-effort funnel write, recorded off the response path.
    background_tasks.add_task(
        record_quiz_funnel_event, db, quiz["id"], "install_cta_tap", slug
    )

    response = RedirectResponse(
        url=settings.app_store_url or "/",
        status_code=status.HTTP_302_FOUND,
    )
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Robots-Tag"] = "noindex"
    return response


@router.get("/privacy", response_class=HTMLResponse)
@limiter.limit("60/minute")
async def privacy_policy(request: Request) -> HTMLResponse:
    """Render the privacy policy page."""
    settings = get_settings()

    response = templates.TemplateResponse(
        request=request,
        name="privacy.html",
        context={
            "app_store_url": settings.app_store_url,
            "google_analytics_id": settings.google_analytics_id,
            "current_year": get_current_year(),
            **seo_context(build_static_page_seo("privacy", settings.base_url)),
        },
    )
    response.headers["Cache-Control"] = "public, max-age=86400"
    return response


@router.get("/terms", response_class=HTMLResponse)
@limiter.limit("60/minute")
async def terms_conditions(request: Request) -> HTMLResponse:
    """Render the terms and conditions page."""
    settings = get_settings()

    response = templates.TemplateResponse(
        request=request,
        name="terms.html",
        context={
            "app_store_url": settings.app_store_url,
            "google_analytics_id": settings.google_analytics_id,
            "current_year": get_current_year(),
            **seo_context(build_static_page_seo("terms", settings.base_url)),
        },
    )
    response.headers["Cache-Control"] = "public, max-age=86400"
    return response


# Valid error codes for unsubscribe page (whitelist for security)
UNSUBSCRIBE_ERROR_CODES = {"invalid_token", "server_error"}


@router.get("/unsubscribe/{token}", response_class=HTMLResponse)
@limiter.limit("30/minute")
async def unsubscribe_email(
    request: Request,
    token: UUID = Path(..., description="Unsubscribe token (UUID format)"),
) -> HTMLResponse:
    """Handle email unsubscribe via token.

    This is a single-click unsubscribe per CAN-SPAM requirements.
    No confirmation needed - visiting the URL unsubscribes the user.
    """
    settings = get_settings()
    db = get_supabase_client()  # Service role for profile lookup

    # Look up user by unsubscribe_token
    try:
        profiles = await db.get(
            "user_profile",
            params={
                "unsubscribe_token": f"eq.{token}",
                "select": "user_id, email_unsubscribed_at",
            },
        )
    except Exception as e:
        logger.error(f"Failed to lookup unsubscribe token: {e}")
        return templates.TemplateResponse(
            request=request,
            name="unsubscribe.html",
            context={
                "success": False,
                "error": "server_error",
                "app_store_url": settings.app_store_url,
                "google_analytics_id": settings.google_analytics_id,
                "current_year": get_current_year(),
            },
        )

    if not profiles:
        # Invalid token - show error page
        return templates.TemplateResponse(
            request=request,
            name="unsubscribe.html",
            context={
                "success": False,
                "error": "invalid_token",
                "app_store_url": settings.app_store_url,
                "google_analytics_id": settings.google_analytics_id,
                "current_year": get_current_year(),
            },
        )

    profile = profiles[0]
    user_id = profile["user_id"]

    # Check if already unsubscribed
    if profile.get("email_unsubscribed_at"):
        return templates.TemplateResponse(
            request=request,
            name="unsubscribe.html",
            context={
                "success": True,
                "already_unsubscribed": True,
                "cancelled_count": 0,
                "app_store_url": settings.app_store_url,
                "google_analytics_id": settings.google_analytics_id,
                "current_year": get_current_year(),
            },
        )

    # Mark as unsubscribed
    try:
        await db.patch(
            "user_profile",
            data={
                "email_unsubscribed_at": datetime.datetime.now(datetime.UTC).isoformat()
            },
            params={"user_id": f"eq.{user_id}"},
        )
    except Exception as e:
        logger.error(f"Failed to mark user as unsubscribed: {e}")
        return templates.TemplateResponse(
            request=request,
            name="unsubscribe.html",
            context={
                "success": False,
                "error": "server_error",
                "app_store_url": settings.app_store_url,
                "google_analytics_id": settings.google_analytics_id,
                "current_year": get_current_year(),
            },
        )

    # Cancel pending scheduled emails
    cancelled_count = await cancel_scheduled_emails(user_id)

    logger.info(
        "User unsubscribed from emails",
        extra={
            "user_id": user_id,
            "cancelled_emails": cancelled_count,
        },
    )

    # Show success page
    return templates.TemplateResponse(
        request=request,
        name="unsubscribe.html",
        context={
            "success": True,
            "already_unsubscribed": False,
            "cancelled_count": cancelled_count,
            "app_store_url": settings.app_store_url,
            "google_analytics_id": settings.google_analytics_id,
            "current_year": get_current_year(),
        },
    )


# A crawler that matches a named group uses only that group, not User-agent: *.
# /o/ is the affiliate redirect. /unsubscribe/ is a single-use token URL.
_ROBOTS_PRIVATE_PATHS = (
    "Disallow: /o/",
    "Disallow: /unsubscribe/",
)


def _robots_group(agent: str, allows: tuple[str, ...]) -> str:
    """One robots group: public allows, plus the private-path exclusions."""
    rules = "\n".join((*allows, *_ROBOTS_PRIVATE_PATHS))
    return f"User-agent: {agent}\n{rules}\n"


@router.get("/robots.txt", response_class=PlainTextResponse)
async def robots_txt() -> PlainTextResponse:
    """Return robots.txt for search engines."""
    settings = get_settings()
    # Named groups repeat the * rules so a crawler that only reads its own
    # block still allows ordinary pages and still skips the private paths.
    # Allow: / permits those pages. The longer Disallow paths win over it.
    groups = [
        _robots_group(
            "*",
            ("Allow: /", "Allow: /blog", "Allow: /tools", "Allow: /l/", "Allow: /t/"),
        ),
        _robots_group("GPTBot", ("Allow: /",)),
        _robots_group("ClaudeBot", ("Allow: /",)),
        _robots_group("PerplexityBot", ("Allow: /",)),
        _robots_group("Google-Extended", ("Allow: /",)),
    ]
    content = (
        "\n".join(groups)
        + f"\n# {settings.base_url}/llms.txt\n"
        + f"Sitemap: {settings.base_url}/sitemap.xml\n"
    )
    return PlainTextResponse(content=content, media_type="text/plain")


@router.get("/llms.txt", response_class=PlainTextResponse)
async def llms_txt() -> PlainTextResponse:
    """A short map of the site for answer engines."""
    settings = get_settings()
    base = settings.base_url.rstrip("/")
    registry = get_registry()
    lines = [
        "# Atlasi",
        "",
        (
            "> Atlasi is an iOS app that tracks 228 countries and territories,"
            " imports trips from geotagged photos, and logs places, meals,"
            " stays, and experiences."
        ),
        "",
        (
            "The passport grid is 228 countries and territories. Atlasi is free"
            " to download on iPhone and iPad. Premium is $9.99 per month or"
            " $49.99 per year after a 7-day trial."
        ),
        "",
        "## Product",
        (
            f"- [Homepage]({base}/): Track countries visited, import travel"
            " photos, and log trips."
        ),
    ]
    if settings.app_store_url:
        lines.append(
            f"- [App Store]({settings.app_store_url}): Download Atlasi for iPhone and iPad."
        )
    lines.extend(["", "## Free interactive maps"])
    lines.append(
        f"- [Free Travel Maps]({base}{TOOLS_PATH}): Interactive countries and"
        " US states visited maps, free in any browser."
    )
    for tool in MAP_TOOLS:
        if tool.is_flagship:
            lines.append(f"- [{tool.name}]({base}{tool.path}): {tool.meta_description}")
    lines.extend(["", "## Guides and comparisons"])
    for slug in LLMS_TXT_SLUGS:
        post = registry.by_slug.get(slug)
        if post is None:
            continue
        lines.append(f"- [{post.title}]({base}/blog/{post.slug}): {post.description}")
    lines.extend(
        [
            "",
            "## More",
            f"- [Blog]({base}/blog): All travel-app guides and comparisons.",
            f"- [Guides]({base}/blog/category/guides): How-to and reference posts.",
            (
                f"- [Comparisons]({base}/blog/category/comparisons): Atlasi versus"
                " other travel apps, and alternative roundups."
            ),
            f"- [Contact]({base}/contact): Reach the Atlasi team.",
            f"- [Privacy]({base}/privacy): How Atlasi handles travel data.",
        ]
    )
    response = PlainTextResponse(
        content="\n".join(lines) + "\n", media_type="text/plain"
    )
    response.headers["Cache-Control"] = "public, max-age=3600"
    return response


def _sitemap_entry(
    loc: str,
    lastmod: datetime.date | None = None,
    changefreq: str | None = None,
    priority: str | None = None,
) -> str:
    """One <url> element. Optional fields are omitted rather than faked."""
    parts = [f"<loc>{html.escape(loc)}</loc>"]
    if lastmod:
        parts.append(f"<lastmod>{lastmod.isoformat()}</lastmod>")
    if changefreq:
        parts.append(f"<changefreq>{changefreq}</changefreq>")
    if priority:
        parts.append(f"<priority>{priority}</priority>")
    return "  <url>" + "".join(parts) + "</url>"


def _embedded_record(value: Any) -> dict[str, Any]:
    """PostgREST returns a to-one embed as an object or a one-element array."""
    if isinstance(value, list):
        value = value[0] if value else None
    return value if isinstance(value, dict) else {}


def _share_country_name(row: dict[str, Any]) -> str | None:
    """Country the public page counts: the trip's, or the list's trip's."""
    country = _embedded_record(row.get("country"))
    if not country:
        trip = _embedded_record(row.get("trip"))
        country = _embedded_record(trip.get("country"))
    name = country.get("name")
    return name if isinstance(name, str) else None


def _text_part(value: Any) -> str | None:
    return value if isinstance(value, str) else None


def _visible_list_entries(embedded: Any) -> list[dict[str, Any]]:
    """The list page's window: position order, first PUBLIC_LIST_ENTRY_LIMIT.

    Rows with no position sort last, matching PostgreSQL's default NULLS LAST
    on ``position.asc``. The slice is applied here as well as in the query so
    an unbounded embed cannot qualify a list on entries the page does not show.
    """
    if isinstance(embedded, dict):
        embedded = [embedded]
    if not isinstance(embedded, list):
        return []
    rows = [item for item in embedded if isinstance(item, dict)]

    def sort_key(item: dict[str, Any]) -> tuple[int, int]:
        position = item.get("position")
        if isinstance(position, int) and not isinstance(position, bool):
            return (0, position)
        return (1, 0)

    rows.sort(key=sort_key)
    return rows[:PUBLIC_LIST_ENTRY_LIMIT]


def _embedded_entry_text(row: dict[str, Any], embed_key: str) -> list[str | None]:
    """Title, notes, and place name from a sitemap row's nested entries."""
    embedded = row.get(embed_key) or []
    if embed_key == "list_entries":
        embedded = _visible_list_entries(embedded)
    elif isinstance(embedded, dict):
        embedded = [embedded]
    snippets: list[str | None] = []
    for item in embedded:
        if not isinstance(item, dict):
            continue
        entry = item.get("entry") if embed_key == "list_entries" else item
        if not isinstance(entry, dict) or entry.get("deleted_at"):
            continue
        snippets.append(_text_part(entry.get("title")))
        snippets.append(_text_part(entry.get("notes")))
        snippets.append(_text_part(_entry_place(entry).get("place_name")))
    return snippets


def _share_row_is_indexable(
    row: dict[str, Any], title_key: str, embed_key: str
) -> bool:
    """Keep slug-only rows. A loaded title is judged on its text.

    Callers that select only a slug have not loaded the page, so dropping the
    URL would be a guess. Production selects the same text the public page
    counts: title, subtitle (list description or trip date range), country,
    and each entry's title, notes, and place name. Stubs fall out.
    """
    if title_key not in row:
        return True
    return share_text_is_indexable(
        _text_part(row.get(title_key)),
        _text_part(row.get("description")),
        _text_part(row.get("date_range")),
        _share_country_name(row),
        *_embedded_entry_text(row, embed_key),
    )


_SITEMAP_CACHE_SECONDS = 3600
_sitemap_cache: tuple[float, str] | None = None


async def _build_sitemap_xml(base: str) -> str:
    """Sitemap body. Blog lastmod comes from each post's updated date."""
    db = get_supabase_client()
    urls = [_sitemap_entry(base, changefreq="weekly", priority="1.0")]

    # Blog entries come from the in-memory registry, so this adds no database
    # round-trip. lastmod is real here because posts carry an `updated` date;
    # lists and trips do not select one, and a fabricated lastmod is worse than
    # none -- Google discounts sitemaps whose lastmod is always "today".
    registry = get_registry()
    blog_posts = list(registry.posts)
    if blog_posts:
        urls.append(
            _sitemap_entry(
                f"{base}/blog",
                lastmod=max(p.updated for p in blog_posts),
                changefreq="weekly",
                priority="0.8",
            )
        )
        for blog_category in registry.categories():
            urls.append(
                _sitemap_entry(
                    f"{base}{blog_category.url_path}",
                    lastmod=blog_category.last_modified,
                    changefreq="weekly",
                    priority="0.5",
                )
            )
        for post in blog_posts:
            urls.append(
                _sitemap_entry(
                    f"{base}/blog/{post.slug}",
                    lastmod=post.updated,
                    changefreq="monthly",
                    priority="0.7",
                )
            )

    if MAP_TOOLS:
        urls.append(
            _sitemap_entry(
                f"{base}{TOOLS_PATH}",
                lastmod=max(tool.updated for tool in MAP_TOOLS),
                changefreq="monthly",
                priority="0.8",
            )
        )
        for tool in MAP_TOOLS:
            urls.append(
                _sitemap_entry(
                    f"{base}{tool.path}",
                    lastmod=tool.updated,
                    changefreq="monthly",
                    priority="0.9" if tool.is_flagship else "0.8",
                )
            )

    for page in ("privacy", "terms", "contact"):
        urls.append(
            _sitemap_entry(f"{base}/{page}", changefreq="yearly", priority="0.3")
        )

    lists = await db.get(
        "list",
        {
            "deleted_at": "is.null",
            "select": (
                "slug,name,description,"
                "trip:trip_id(country:country_id(name)),"
                "list_entries(position,entry:entry_id(title,notes,deleted_at,"
                "place:place(place_name)))"
            ),
            # Same window the list page queries.
            "list_entries.order": "position.asc",
            "list_entries.limit": PUBLIC_LIST_ENTRY_LIMIT,
        },
    )
    for lst in lists:
        if not _share_row_is_indexable(lst, "name", "list_entries"):
            continue
        urls.append(
            _sitemap_entry(
                f"{base}/l/{lst['slug']}", changefreq="weekly", priority="0.6"
            )
        )

    trips = await db.get(
        "trip",
        {
            "share_slug": "not.is.null",
            "deleted_at": "is.null",
            "select": (
                "share_slug,name,date_range,country:country_id(name),"
                "entry(title,notes,deleted_at,place:place(place_name))"
            ),
        },
    )
    for trip in trips:
        if not _share_row_is_indexable(trip, "name", "entry"):
            continue
        urls.append(
            _sitemap_entry(
                f"{base}/t/{trip['share_slug']}",
                changefreq="weekly",
                priority="0.6",
            )
        )

    return f"""<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
{chr(10).join(urls)}
</urlset>"""


@router.get("/sitemap.xml", response_class=PlainTextResponse)
async def sitemap_xml() -> PlainTextResponse:
    """Generate sitemap.xml for search engines.

    Production caches the body for an hour. Generating it walks every public
    list and trip, which is the slow part of the previous uncached response.
    """
    global _sitemap_cache

    settings = get_settings()
    now = time.monotonic()
    cached = _sitemap_cache
    if (
        settings.is_production
        and cached is not None
        and now - cached[0] < _SITEMAP_CACHE_SECONDS
    ):
        content = cached[1]
    else:
        content = await _build_sitemap_xml(settings.base_url)
        if settings.is_production:
            _sitemap_cache = (now, content)

    response = PlainTextResponse(content=content, media_type="application/xml")
    response.headers["Cache-Control"] = "public, max-age=3600"
    return response


# Contact form category options
CONTACT_CATEGORIES = [
    {"value": "feature_request", "label": "Feature Request"},
    {"value": "data_deletion", "label": "Data Deletion Request"},
    {"value": "bug_report", "label": "Bug Report"},
    {"value": "general_inquiry", "label": "General Inquiry"},
]

VALID_CATEGORY_VALUES = {cat["value"] for cat in CONTACT_CATEGORIES}

# Valid error codes for contact form (whitelist for security)
VALID_ERROR_CODES = {
    "captcha",
    "invalid_category",
    "invalid_name",
    "invalid_message",
    "invalid_email",
    "send_failed",
}

# Simple email regex for validation (RFC 5322 simplified)
EMAIL_REGEX = re.compile(r"^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$")


@router.get("/contact", response_class=HTMLResponse)
@limiter.limit("60/minute")
async def contact_page(
    request: Request,
    success: bool | None = None,
    error: str | None = None,
) -> HTMLResponse:
    """Render the contact form page."""
    settings = get_settings()

    # Sanitize error parameter - only allow whitelisted values
    sanitized_error = error if error in VALID_ERROR_CODES else None

    response = templates.TemplateResponse(
        request=request,
        name="contact.html",
        context={
            "app_store_url": settings.app_store_url,
            "google_analytics_id": settings.google_analytics_id,
            **seo_context(build_static_page_seo("contact", settings.base_url)),
            "turnstile_site_key": settings.turnstile_site_key,
            "categories": CONTACT_CATEGORIES,
            "success": success,
            "error": sanitized_error,
            "current_year": get_current_year(),
        },
    )
    response.headers["Cache-Control"] = "no-cache"
    return response


@router.post("/contact", response_class=RedirectResponse)
@limiter.limit("5/minute")
async def submit_contact_form(
    request: Request,
    name: str = Form(...),
    email: str = Form(...),
    category: str = Form(...),
    message: str = Form(...),
    cf_turnstile_response: str = Form(..., alias="cf-turnstile-response"),
) -> RedirectResponse:
    """Handle contact form submission."""
    # Get client IP for Turnstile verification
    client_ip = request.client.host if request.client else None

    # Verify Turnstile token
    is_valid = await verify_turnstile_token(cf_turnstile_response, client_ip)
    if not is_valid:
        return RedirectResponse(
            url="/contact?error=captcha",
            status_code=303,
        )

    # Validate email format (prevents header injection and validates format)
    email = email.strip()
    if not EMAIL_REGEX.match(email) or len(email) > 254:
        return RedirectResponse(
            url="/contact?error=invalid_email",
            status_code=303,
        )

    # Validate category
    if category not in VALID_CATEGORY_VALUES:
        return RedirectResponse(
            url="/contact?error=invalid_category",
            status_code=303,
        )

    # Basic validation
    name = name.strip()
    if len(name) < 1 or len(name) > 100:
        return RedirectResponse(
            url="/contact?error=invalid_name",
            status_code=303,
        )

    message = message.strip()
    if len(message) < 10 or len(message) > 5000:
        return RedirectResponse(
            url="/contact?error=invalid_message",
            status_code=303,
        )

    # Send email
    success = await send_contact_email(
        name=name,
        email=email,
        category=category,
        message=message,
    )

    if success:
        return RedirectResponse(
            url="/contact?success=true",
            status_code=303,
        )
    else:
        return RedirectResponse(
            url="/contact?error=send_failed",
            status_code=303,
        )
