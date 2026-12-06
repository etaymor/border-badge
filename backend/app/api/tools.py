"""Free interactive visited-map tools under /tools.

Same conventions as ``app/api/blog.py``: the shared Jinja environment and rate
limiter from ``app.main``, an explicit ``Cache-Control`` on every response, and
SEO context spread from :func:`seo_context`. The pages are fully server-rendered;
``visited-map.js`` only adds interaction on top.
"""

import datetime
from typing import Any

from fastapi import APIRouter, Path, Request
from fastapi.responses import HTMLResponse

from app.core.blog import get_registry
from app.core.config import get_settings
from app.core.map_tools import (
    MAP_TOOLS,
    MAP_TOOLS_BY_SLUG,
    build_map_layers,
    build_map_tool_config,
    build_map_tool_seo,
    build_map_tool_structured_data,
    build_tools_index_seo,
    build_tools_index_structured_data,
    destination_groups,
    related_tools,
)
from app.core.seo import seo_context
from app.main import limiter, templates

router = APIRouter()

# Matches the blog: a map shared to a group chat is opened by many people behind
# one NAT, and that spike is the traffic these pages exist to capture.
TOOLS_RATE_LIMIT = "120/minute"
TOOLS_CACHE_CONTROL = "public, max-age=3600, stale-while-revalidate=86400"


def _base_context() -> dict[str, Any]:
    settings = get_settings()
    return {
        "app_store_url": settings.app_store_url,
        "google_analytics_id": settings.google_analytics_id,
        "current_year": datetime.datetime.now(datetime.UTC).year,
    }


def _not_found(request: Request) -> HTMLResponse:
    """HTML 404 that is never cached, so a later deploy adding the slug wins."""
    response = templates.TemplateResponse(
        request=request,
        name="tools_not_found.html",
        status_code=404,
        context={
            **_base_context(),
            "page_title": "Map not found - Atlasi",
            "page_description": "That map could not be found.",
            "tools": MAP_TOOLS,
        },
    )
    response.headers["Cache-Control"] = "no-store"
    return response


@router.get("/tools", response_class=HTMLResponse, include_in_schema=False)
@limiter.limit(TOOLS_RATE_LIMIT)
async def tools_index(request: Request) -> HTMLResponse:
    """Hub page linking every map tool."""
    settings = get_settings()
    response = templates.TemplateResponse(
        request=request,
        name="tools_index.html",
        context={
            **_base_context(),
            **seo_context(build_tools_index_seo(settings.base_url)),
            "flagship_tools": [tool for tool in MAP_TOOLS if tool.is_flagship],
            "regional_tools": [tool for tool in MAP_TOOLS if not tool.is_flagship],
            "structured_data": build_tools_index_structured_data(settings.base_url),
        },
    )
    response.headers["Cache-Control"] = TOOLS_CACHE_CONTROL
    return response


@router.get("/tools/{slug}", response_class=HTMLResponse, include_in_schema=False)
@limiter.limit(TOOLS_RATE_LIMIT)
async def tool_page(
    request: Request,
    # No regex pattern: a malformed slug should 404 like any unknown page, not 422.
    slug: str = Path(..., min_length=1, max_length=80),
) -> HTMLResponse:
    """One interactive map."""
    tool = MAP_TOOLS_BY_SLUG.get(slug)
    if tool is None:
        return _not_found(request)

    settings = get_settings()
    registry = get_registry()
    related_posts = [
        post
        for post in (registry.get(s) for s in tool.related_blog_slugs)
        if post is not None
    ]
    response = templates.TemplateResponse(
        request=request,
        name="tool_map.html",
        context={
            **_base_context(),
            **seo_context(build_map_tool_seo(tool, settings.base_url)),
            "tool": tool,
            "layers": build_map_layers(tool),
            "groups": destination_groups(tool),
            "map_config": build_map_tool_config(tool),
            "related_tools": related_tools(tool),
            "related_posts": related_posts,
            "structured_data": build_map_tool_structured_data(tool, settings.base_url),
        },
    )
    response.headers["Cache-Control"] = TOOLS_CACHE_CONTROL
    return response
