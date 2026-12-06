"""FastAPI application entry point."""

import logging
import secrets
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from contextvars import ContextVar
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

import jwt
from fastapi import FastAPI
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from slowapi import Limiter
from slowapi.errors import RateLimitExceeded
from slowapi.util import get_remote_address
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import FileResponse, RedirectResponse, Response
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.core.config import get_settings
from app.core.http_client import (
    close_http_client,
    close_places_client,
    close_vision_client,
    get_places_client,
    get_vision_client,
)
from app.core.logging import setup_logging
from app.core.posthog import shutdown_posthog
from app.core.security import jwks_cache
from app.core.urls import safe_external_url

# ContextVar for accessing request in rate limit functions
_request_ctx_var: ContextVar[Request | None] = ContextVar(
    "request_context", default=None
)


def get_request_context() -> Request | None:
    """Get the current request from context (for use in rate limit functions)."""
    return _request_ctx_var.get()


# CSP nonce key for request state
CSP_NONCE_KEY = "csp_nonce"

# Template and static file paths
APP_DIR = Path(__file__).parent
TEMPLATES_DIR = APP_DIR / "templates"
STATIC_DIR = APP_DIR / "static"

# Get settings first so we can use them in template globals
settings = get_settings()

# Setup logging early
setup_logging(debug=settings.debug)

# Jinja2 templates instance (shared across the application)
templates = Jinja2Templates(directory=str(TEMPLATES_DIR), autoescape=True)
templates.env.filters["safe_external_url"] = safe_external_url
templates.env.globals["is_production"] = settings.is_production
templates.env.globals["apple_app_id"] = settings.apple_app_id


def get_rate_limit_key(request: Request) -> str:
    """Get rate limit key - user ID if authenticated, IP otherwise.

    For authenticated requests, rate limits are tracked per-user.
    For unauthenticated requests, rate limits fall back to IP-based tracking.
    """
    auth_header = request.headers.get("Authorization", "")
    if auth_header.startswith("Bearer "):
        try:
            token = auth_header[7:]
            # Decode without verification to extract subject
            # Full verification happens in the security middleware
            payload = jwt.decode(token, options={"verify_signature": False})
            user_id = payload.get("sub")
            if user_id:
                return f"user:{user_id}"
        except Exception:
            # If token parsing fails, fall back to IP-based limiting
            pass
    return f"ip:{get_remote_address(request)}"


# Rate limiter instance (shared across the application).
#
# The limiter's built-in header injection stays OFF: in the installed version it
# raises on handlers that return Pydantic models, which is nearly every route
# here. `Retry-After` is set by `rate_limit_exceeded_handler` below instead.
#
# NOTE: the default storage is in-memory, so every limit registered against this
# instance is PER PROCESS. Adding a uvicorn worker or a replica multiplies the
# accepted request rate by the worker count -- and, for the photo-import route,
# multiplies the process-wide outbound Google fan-out
# (`MAX_CONCURRENT_PLACES_REQUESTS_PROCESS`) along with it. The two scale
# together and have to be reasoned about as one capacity number.
limiter = Limiter(key_func=get_rate_limit_key)


# Window length, in seconds, of each granularity our own `"N/window"` limit
# specs use. Deriving `Retry-After` from our configuration rather than from the
# limiter library's exception object keeps the header free of version coupling
# to that library's internals.
_RATE_LIMIT_GRANULARITY_SECONDS: dict[str, int] = {
    "second": 1,
    "minute": 60,
    "hour": 3600,
    "day": 86400,
}

# Retry-After budgets keyed by request path, populated by
# `register_rate_limit_window` from the same constant that configures the
# decorator. Paths absent from this map get no header, exactly as before.
_rate_limit_windows: dict[str, int] = {}


def rate_limit_window_seconds(limit_spec: str) -> int:
    """Window length in seconds for one of our `"N/window"` limit specs.

    Args:
        limit_spec: A spec as written in a `@limiter.limit(...)` decorator,
            e.g. `"40/minute"`.

    Raises:
        ValueError: If the spec uses a granularity we do not map.
    """
    _, _, granularity = limit_spec.partition("/")
    granularity = granularity.strip().lower().rstrip("s")
    try:
        return _RATE_LIMIT_GRANULARITY_SECONDS[granularity]
    except KeyError as exc:
        raise ValueError(f"Unsupported rate limit spec: {limit_spec!r}") from exc


def register_rate_limit_window(path: str, limit_spec: str) -> None:
    """Record a path's limit window so its 429s can carry a `Retry-After`."""
    _rate_limit_windows[path] = rate_limit_window_seconds(limit_spec)


def retry_after_seconds_for_path(path: str) -> int | None:
    """Registered Retry-After budget for `path`, or None if unregistered."""
    return _rate_limit_windows.get(path)


def tripped_limit_window_seconds(exc: RateLimitExceeded) -> int | None:
    """Window length of the specific limit that rejected the request.

    A route may carry more than one limit (U7 pairs a sustained per-minute
    limit with a per-second burst cap). The registered per-path window is the
    SUSTAINED one, so reporting it for a burst rejection would tell the client
    to wait a minute for a window that reopens in a second. The tripped limit
    knows its own window, so it is preferred when it is readable.

    Defensive by construction: the attribute chain is the rate-limit library's
    internal shape, so anything unexpected falls back to the registered window.
    """
    try:
        expiry = exc.limit.limit.get_expiry()  # type: ignore[union-attr]
    except Exception:
        return None
    return expiry if isinstance(expiry, int) and expiry > 0 else None


# Import API router after limiter is defined so other modules can safely
# import the shared limiter from this module without circular import issues.
from app.api import router as api_router  # noqa: E402, I001


logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    """Application lifespan context manager for startup/shutdown events."""
    # Startup validation - warn about auth misconfiguration early
    if settings.supabase_jwt_secret and not settings.supabase_url:
        logger.error(
            "AUTH_MISCONFIGURATION: SUPABASE_JWT_SECRET is set but "
            "SUPABASE_URL is missing. Token validation will fail. "
            "Set SUPABASE_URL to your Supabase project URL."
        )

    # Startup validation - Supabase API keys. The legacy JWT keys still work
    # as a fallback but leaked in the Railway incident; flag any deploy that
    # is still running on them.
    if not settings.supabase_secret_key:
        if settings.supabase_service_role_key:
            logger.warning(
                "SUPABASE_LEGACY_KEY_IN_USE: SUPABASE_SECRET_KEY is not set; "
                "falling back to the legacy service_role key."
            )
        else:
            logger.error(
                "SUPABASE_MISCONFIGURATION: neither SUPABASE_SECRET_KEY nor "
                "SUPABASE_SERVICE_ROLE_KEY is set. Admin operations will fail."
            )
    if settings.supabase_jwt_secret:
        logger.warning(
            "SUPABASE_LEGACY_JWT_ACCEPTED: SUPABASE_JWT_SECRET is set, so HS256 "
            "tokens signed with the legacy secret are still accepted."
        )

    # Startup - warm the signing-key cache so the first asymmetric token of a
    # process verifies without a fetch on the request path.
    if settings.supabase_url:
        await jwks_cache.refresh(settings.supabase_url)

    # Startup validation - warn if Google Places API key is missing
    if not settings.google_places_api_key:
        logger.warning(
            "PHOTOS_FEATURE_UNAVAILABLE: GOOGLE_PLACES_API_KEY is not set. "
            "Photo import place suggestions will fail. "
            "Set this env var or disable the feature."
        )

    # Startup info - PostHog analytics status
    if settings.posthog_configured:
        logger.info("PostHog analytics enabled")
    else:
        logger.info("PostHog analytics disabled (no POSTHOG_API_KEY)")

    # Startup validation - warn if RevenueCat config is missing in production
    if settings.is_production and not settings.revenuecat_configured:
        missing_fields = ", ".join(settings.revenuecat_missing_fields)
        logger.error(
            "REVENUECAT_MISCONFIGURATION: Missing %s. "
            "Subscription verification and webhooks will fail until set.",
            missing_fields,
        )

    # Startup validation - warn if ad tracking credentials are missing in production
    if settings.is_production and not settings.ad_tracking_configured:
        for platform, fields in settings.ad_tracking_missing_fields.items():
            logger.error(
                "AD_TRACKING_MISCONFIGURATION: %s missing %s. "
                "Server-side ad events will silently fail until set.",
                platform,
                ", ".join(fields),
            )
    # Startup - build the private Places and vision pools once, so the first
    # photo import of a process does not pay pool construction on the request
    # path. Both are separate from the shared app client on purpose: its
    # keepalive budget sits below what one import's fan-out uses, so routing
    # either through it evicted the app's database connections mid-import.
    get_places_client()
    get_vision_client()

    yield
    # Shutdown - close shared HTTP client
    await close_http_client()
    # Shutdown - close the private Places client
    await close_places_client()
    # Shutdown - close the private vision client
    await close_vision_client()
    # Shutdown - flush and close PostHog client
    shutdown_posthog()


def generate_csp_nonce() -> str:
    """Generate a cryptographically secure nonce for CSP."""
    return secrets.token_urlsafe(16)


# Public share-page route prefixes (/l/{slug} lists, /t/{slug} trips). These are
# the only pages that embed the Google Maps JS API, so they are the only ones
# that get the relaxed Maps-compatible CSP below.
SHARE_ROUTE_PREFIXES = ("/l/", "/t/")


def is_share_route(path: str) -> bool:
    """True for the public list/trip share pages that render a Google Map."""
    return path.startswith(SHARE_ROUTE_PREFIXES)


def _build_default_csp(nonce: str) -> str:
    """Strict policy for every route that is not a share page.

    Google Fonts CSS from fonts.googleapis.com is allowed as an external
    stylesheet. Any inline style/script in a template must carry
    nonce="{{ request.state.csp_nonce }}".
    """
    return (
        "default-src 'self'; "
        "img-src 'self' https://*.supabase.co https://places.googleapis.com https://*.ggpht.com https://lh3.googleusercontent.com data:; "
        f"style-src 'self' 'nonce-{nonce}' https://fonts.googleapis.com; "
        "font-src 'self' https://fonts.gstatic.com; "
        f"script-src 'self' 'nonce-{nonce}' https://www.googletagmanager.com https://challenges.cloudflare.com; "
        "frame-src https://challenges.cloudflare.com; "
        "connect-src 'self' https://www.google-analytics.com https://analytics.google.com"
    )


def _build_maps_csp(nonce: str) -> str:
    """Google-recommended strict (nonce-based) Maps policy for share pages.

    Three non-obvious requirements, each of which fails at runtime rather than
    at build time:

    * ``'unsafe-eval'`` -- the Maps JS API does not initialize without it. This
      is the security give, and confining it to the two share routes (rather
      than relaxing the app-wide policy) is the whole point of the branch.
    * ``blob:`` in script-src/connect-src plus ``worker-src blob:`` -- Maps
      spins up blob-backed workers.
    * ``*.googleapis.com`` in connect-src/img-src -- since Q2 2023 Maps
      *hard-rejects* requests from a page whose CSP omits it (an API-level
      refusal, not merely a browser-blocked resource).

    ``style-src`` deliberately keeps the nonce and stays free of
    ``'unsafe-inline'`` (R10). It must also keep ``'self'``: Google's published
    template omits it, because their example page has no stylesheet of its own
    -- ours does, and without ``'self'`` the browser blocks styles.css and the
    page renders entirely unstyled. This is invisible to the test suite and
    obvious in a browser, which is why the plan mandated loading the page.

    Because a nonce cannot be applied to a ``style=`` *attribute*, the templates
    must not carry inline styles: per-category color comes from CSS classes
    keyed on the entry type instead.

    ``'strict-dynamic'`` makes host allowlists in script-src ignored by browsers
    that support it, which means the Google Analytics tag -- a plain
    ``<script src>`` in base.html -- would be blocked outright. GA is loaded
    from a nonce'd element, so it survives ``'strict-dynamic'``; the host is kept
    for older browsers that ignore the keyword and fall back to the allowlist.
    """
    return (
        "default-src 'self'; "
        "img-src 'self' https://*.googleapis.com https://*.gstatic.com *.google.com *.googleusercontent.com https://places.googleapis.com https://*.ggpht.com https://lh3.googleusercontent.com https://*.supabase.co data:; "
        f"style-src 'self' 'nonce-{nonce}' https://fonts.googleapis.com; "
        "font-src 'self' https://fonts.gstatic.com; "
        f"script-src 'nonce-{nonce}' 'strict-dynamic' 'self' https: 'unsafe-eval' blob: https://www.googletagmanager.com; "
        "frame-src *.google.com; "
        "connect-src 'self' https://*.googleapis.com *.google.com https://*.gstatic.com https://www.google-analytics.com https://analytics.google.com data: blob:; "
        "worker-src blob:"
    )


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    """Add security headers to all responses.

    Generates a per-request CSP nonce for inline styles/scripts.
    The nonce is stored in request.state and can be accessed in templates.
    Also stores request in ContextVar for rate limit functions to access.

    The CSP itself branches: the public share pages (``/l/``, ``/t/``) render a
    Google Map and get a Maps-compatible policy; everything else keeps the
    stricter default.
    """

    async def dispatch(self, request: Request, call_next) -> Response:  # type: ignore[no-untyped-def]
        # Store request in context var for rate limit functions
        token = _request_ctx_var.set(request)

        # Generate nonce for this request
        nonce = generate_csp_nonce()
        request.state.csp_nonce = nonce

        try:
            response = await call_next(request)
        finally:
            _request_ctx_var.reset(token)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["X-XSS-Protection"] = "1; mode=block"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"

        if is_share_route(request.url.path):
            response.headers["Content-Security-Policy"] = _build_maps_csp(nonce)
        else:
            response.headers["Content-Security-Policy"] = _build_default_csp(nonce)
        return response


class TrailingSlashCanonicalizeMiddleware(BaseHTTPMiddleware):
    """301 any non-root path that ends with a slash, before Starlette's 307."""

    async def dispatch(self, request: Request, call_next) -> Response:  # type: ignore[no-untyped-def]
        path = request.url.path
        if path != "/" and path.endswith("/"):
            target = str(request.url.replace(path=path.rstrip("/")))
            return RedirectResponse(url=target, status_code=301)
        return await call_next(request)


def _www_to_apex_location(request: Request) -> str | None:
    host = request.headers.get("host", "").split(":", 1)[0].lower()
    public = urlsplit(settings.base_url)
    apex = (public.hostname or "").lower()
    if not apex or host != f"www.{apex}":
        return None
    return urlunsplit(
        (
            public.scheme or "https",
            public.netloc,
            request.url.path,
            request.url.query,
            "",
        )
    )


class WwwToApexMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next) -> Response:  # type: ignore[no-untyped-def]
        location = _www_to_apex_location(request)
        if location is None:
            return await call_next(request)
        return RedirectResponse(url=location, status_code=301)


def https_redirect_location(request: Request) -> str | None:
    """HTTPS apex URL when a proxy forwarded plain HTTP for the public host.

    Internal health checks hit the container over HTTP and do not send
    X-Forwarded-Proto, so they are left alone. http://www is sent to the apex
    in the same hop, instead of www-then-https.
    """
    forwarded = request.headers.get("x-forwarded-proto", "")
    proto = forwarded.split(",")[0].strip().lower()
    if proto != "http":
        return None
    public = urlsplit(settings.base_url)
    if (public.scheme or "").lower() != "https" or not public.netloc:
        return None
    host = request.headers.get("host", "").split(":", 1)[0].lower()
    apex = (public.hostname or "").lower()
    if not apex or host not in {apex, f"www.{apex}"}:
        return None
    return urlunsplit(("https", public.netloc, request.url.path, request.url.query, ""))


class HttpsRedirectMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next) -> Response:  # type: ignore[no-untyped-def]
        if settings.is_production:
            location = https_redirect_location(request)
            if location is not None:
                # 308 is permanent, like 301, and keeps the method and body.
                # A 301 may be replayed as GET, which would drop a POST.
                return RedirectResponse(url=location, status_code=308)
        return await call_next(request)


class HeadAsGetMiddleware:
    """Serve HEAD through the GET handlers, then drop the body.

    Pure ASGI on purpose: the app below sees a *copy* of the scope with
    ``method="GET"``, while the server's own scope keeps ``HEAD``. uvicorn reads
    that scope's method on ``http.response.start`` to decide it expects zero
    body bytes; mutating the shared scope made it expect the GET
    ``content-length`` and raise "Response content shorter than
    Content-Length". The GET headers (including ``content-length``) pass
    through unchanged, as RFC 9110 allows for HEAD.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or scope["method"] != "HEAD":
            await self.app(scope, receive, send)
            return

        async def send_without_body(message: Message) -> None:
            if message["type"] != "http.response.body":
                await send(message)
            elif not message.get("more_body", False):
                await send({"type": "http.response.body", "body": b""})

        await self.app({**scope, "method": "GET"}, receive, send_without_body)


app = FastAPI(
    title="Atlasi API",
    description="Backend API for the Atlasi travel tracking app",
    version="0.1.0",
    docs_url="/docs" if settings.debug else None,
    redoc_url="/redoc" if settings.debug else None,
    lifespan=lifespan,
)


async def rate_limit_exceeded_handler(
    request: Request, exc: RateLimitExceeded
) -> Response:
    """Custom rate limit handler returning JSON response matching our API format.

    `RateLimitExceeded` carries no retry-after attribute, so before this the
    header was never sent and clients fell back to a hard-coded guess. The wait
    comes from the limit that actually fired, falling back to the window we
    configured for the path (see `register_rate_limit_window`). Because the
    limiter uses a fixed window and does not expose the reset instant, the value
    is an **upper bound** on the wait, not the exact reset -- the response says
    so explicitly.
    """
    from fastapi.responses import JSONResponse

    route = request.scope.get("route")
    path = getattr(route, "path", None) or request.url.path
    retry_after = (
        getattr(exc, "retry_after", None)
        or tripped_limit_window_seconds(exc)
        or retry_after_seconds_for_path(path)
    )
    headers = {"Retry-After": str(retry_after)} if retry_after else {}

    return JSONResponse(
        status_code=429,
        content={
            "detail": "Rate limit exceeded. Please try again later.",
            "retry_after": retry_after,
            "retry_after_is_upper_bound": retry_after is not None,
        },
        headers=headers,
    )


async def photo_suggest_validation_logging_handler(
    request: Request, exc: RequestValidationError
) -> Response:
    """Log Pydantic 422 detail for /photos/suggest-places, then default response.

    Production access logs only show "422" with no field detail, which has burned
    us twice on this route (vision payload size, then per-cluster photo cap).
    Logging exc.errors() here makes the next failure self-diagnosing without a
    second deploy. Scoped to one path to avoid noisy logs elsewhere.

    Body is intentionally not logged: it can contain base64 image data.
    """
    if request.url.path == "/photos/suggest-places":
        errors = exc.errors()
        # Strip 'input' from each error to avoid leaking base64 payloads.
        sanitized = [{k: v for k, v in err.items() if k != "input"} for err in errors]
        logger.warning(
            "Validation 422 on /photos/suggest-places",
            extra={
                "path": request.url.path,
                "error_count": len(errors),
                "errors": sanitized,
            },
        )
    return await request_validation_exception_handler(request, exc)


# Add rate limiter to app state and exception handler
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, rate_limit_exceeded_handler)
app.add_exception_handler(
    RequestValidationError, photo_suggest_validation_logging_handler
)

# Add security headers middleware
app.add_middleware(SecurityHeadersMiddleware)
app.add_middleware(TrailingSlashCanonicalizeMiddleware)
app.add_middleware(HeadAsGetMiddleware)
app.add_middleware(WwwToApexMiddleware)
app.add_middleware(HttpsRedirectMiddleware)

# Configure CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"] if settings.is_development else settings.allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Mount static files
app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")

# Include API routers
app.include_router(api_router)


@app.get("/health", tags=["health"])
async def health_check() -> dict[str, str]:
    """
    Health check endpoint.

    Returns a simple status to verify the API is running.
    """
    return {"status": "ok"}


@app.get("/.well-known/apple-app-site-association", tags=["apple"])
async def apple_app_site_association() -> FileResponse:
    """
    Serve Apple App Site Association file for Universal Links.

    This file tells iOS which app should handle links from atlasi.app domain.
    Must be served with application/json content type.
    """
    aasa_path = STATIC_DIR / ".well-known" / "apple-app-site-association"
    return FileResponse(
        path=str(aasa_path),
        media_type="application/json",
    )


@app.get("/share", tags=["apple"])
async def share_universal_link(request: Request, url: str | None = None) -> Response:
    """
    Universal Link handler for iOS Share Extension.

    When the Atlasi app is installed with Associated Domains, iOS intercepts
    this URL and opens the app directly, passing the url parameter.

    If the app isn't installed, this page is shown as a fallback with
    instructions to download the app.
    """
    # Use template to properly include CSP nonce for inline styles
    return templates.TemplateResponse(
        request=request,
        name="share_fallback.html",
        context={"nonce": request.state.csp_nonce},
    )
