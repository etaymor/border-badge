"""API route handlers."""

from fastapi import APIRouter

from app.api import (
    ad_events,
    admin,
    blog,
    classification,
    countries,
    entries,
    ingest,
    lists,
    media,
    outbound,
    photos,
    places,
    profile,
    public,
    public_quiz,
    quiz,
    subscriptions,
    tools,
    trips,
    webhooks,
    welcome,
)

router = APIRouter()

# Public routes first so unauthenticated landing/list/trip pages resolve before
# authenticated API routers.
router.include_router(public.router, tags=["public"])
# Anonymous quiz play JSON endpoints live under the same /q/{slug} space as
# the public quiz page, so they sit with the public routes.
router.include_router(public_quiz.router, tags=["public-quiz"])
# Blog and free map tools sit with the other public HTML pages. Every path is
# under a literal /blog or /tools segment, so they cannot collide with an
# authenticated router regardless of order.
router.include_router(blog.router, tags=["blog"])
router.include_router(tools.router, tags=["tools"])
router.include_router(outbound.router, tags=["outbound"])
router.include_router(countries.router, prefix="/countries", tags=["countries"])
router.include_router(profile.router, prefix="/profile", tags=["profile"])
router.include_router(trips.router, prefix="/trips", tags=["trips"])
router.include_router(entries.router, tags=["entries"])
router.include_router(places.router, prefix="/places", tags=["places"])
router.include_router(media.router, prefix="/media/files", tags=["media"])
router.include_router(lists.router, tags=["lists"])
router.include_router(
    classification.router, prefix="/classify", tags=["classification"]
)
router.include_router(ingest.router, tags=["ingest"])
router.include_router(admin.router, tags=["admin"])
router.include_router(welcome.router, tags=["welcome"])
router.include_router(photos.router, tags=["photos"])
router.include_router(quiz.router, tags=["quiz"])
router.include_router(
    subscriptions.router, prefix="/subscriptions", tags=["subscriptions"]
)
router.include_router(webhooks.router, prefix="/webhooks", tags=["webhooks"])
router.include_router(ad_events.router, tags=["ad-events"])
