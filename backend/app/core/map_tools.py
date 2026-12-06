"""Free interactive visited-map tools served under /tools.

One registry drives every page: destination tables live in
``map_tools_data.py``, per-map specifications live in ``map_tools_specs.py``,
and this module builds the SVG layers, browser config, and SEO metadata.
"""

import json
from functools import cache
from pathlib import Path
from typing import Any

from app.core.map_tools_data import (
    COUNTRIES_228,
    COUNTRY_STORAGE_KEY,
    TOOLS_PATH,
    TOOLS_UPDATED,
    TRAVELER_PERCENTILE_BANDS,
    UN_RECOGNITIONS,
    US_CENSUS_REGIONS,
    US_DESTINATIONS,
    US_STATES_STORAGE_KEY,
    DatasetKind,
    DenominatorMode,
    DestinationGroup,
    DestinationItem,
    MapLayers,
    MapShape,
    MapToolSpec,
    estimate_traveler_percentile,
)
from app.core.map_tools_specs import (
    AFRICA_TOOL,
    ASIA_TOOL,
    CARIBBEAN_TOOL,
    CENTRAL_AMERICA_TOOL,
    COUNTRIES_TOOL,
    EUROPE_TOOL,
    MAP_TOOLS,
    MAP_TOOLS_BY_SLUG,
    OCEANIA_TOOL,
    SOUTH_AMERICA_TOOL,
    US_STATES_TOOL,
)
from app.core.seo import (
    SEOContext,
    build_breadcrumbs,
    build_faq_page,
    build_organization,
)
from app.schemas.blog import DEFAULT_OG_IMAGE_PATH

__all__ = [
    "AFRICA_TOOL",
    "ASIA_TOOL",
    "CARIBBEAN_TOOL",
    "CENTRAL_AMERICA_TOOL",
    "COUNTRIES_228",
    "COUNTRIES_TOOL",
    "COUNTRY_STORAGE_KEY",
    "DatasetKind",
    "DenominatorMode",
    "DestinationGroup",
    "DestinationItem",
    "EUROPE_TOOL",
    "GEOMETRY_DIR",
    "GEOMETRY_FILES",
    "MAP_TOOLS",
    "MAP_TOOLS_BY_SLUG",
    "MapLayers",
    "MapShape",
    "MapToolSpec",
    "OCEANIA_TOOL",
    "SOUTH_AMERICA_TOOL",
    "TOOLS_INDEX_DESCRIPTION",
    "TOOLS_INDEX_SEO_TITLE",
    "TOOLS_PATH",
    "TOOLS_UPDATED",
    "TRAVELER_PERCENTILE_BANDS",
    "UN_RECOGNITIONS",
    "US_CENSUS_REGIONS",
    "US_DESTINATIONS",
    "US_STATES_STORAGE_KEY",
    "US_STATES_TOOL",
    "build_map_layers",
    "build_map_tool_config",
    "build_map_tool_seo",
    "build_map_tool_structured_data",
    "build_tools_index_seo",
    "build_tools_index_structured_data",
    "destination_groups",
    "estimate_traveler_percentile",
    "get_map_geometry",
    "related_tools",
]

GEOMETRY_DIR = Path(__file__).resolve().parent.parent / "static" / "data"
# Oceania straddles the 180th meridian, where the world projection is cut, so
# it renders from a copy of the world geometry centred on the Pacific.
GEOMETRY_FILES: dict[DatasetKind, str] = {
    "world": "world-paths.json",
    "pacific": "pacific-paths.json",
    "us-states": "us-states-paths.json",
}

# ---------------------------------------------------------------------------
# Geometry and page data
# ---------------------------------------------------------------------------


@cache
def get_map_geometry(dataset_kind: str) -> dict[str, Any]:
    """Parsed geometry JSON for a dataset. Raises KeyError for an unknown kind."""
    filename = GEOMETRY_FILES[dataset_kind]  # type: ignore[index]
    with (GEOMETRY_DIR / filename).open(encoding="utf-8") as handle:
        return json.load(handle)


def _view_extent(view_box: str) -> tuple[float, float, float, float]:
    x, y, width, height = (float(part) for part in view_box.split())
    return x, y, x + width, y + height


def _overlaps(bbox: list[float], extent: tuple[float, float, float, float]) -> bool:
    return not (
        bbox[2] < extent[0]
        or bbox[0] > extent[2]
        or bbox[3] < extent[1]
        or bbox[1] > extent[3]
    )


def build_map_layers(tool: MapToolSpec) -> MapLayers:
    """SVG layers for a tool, with context land culled to its viewBox.

    On a regional map every country outside the region is muted context, so
    Europe still shows the coast of North Africa instead of floating in ocean.
    """
    geometry = get_map_geometry(tool.dataset_kind)
    paths: dict[str, dict[str, Any]] = geometry["paths"]
    extent = _view_extent(tool.view_box)
    own_codes = {item.code for item in tool.destinations}

    context = [
        shape["d"]
        for shape in geometry["contextPaths"]
        if _overlaps(shape["bbox"], extent)
    ]
    context.extend(
        entry["d"]
        for code, entry in paths.items()
        if code not in own_codes and entry["d"] and _overlaps(entry["bbox"], extent)
    )

    regions: list[MapShape] = []
    dots: list[MapShape] = []
    for item in tool.destinations:
        entry = paths[item.code]
        shape = MapShape(
            item=item,
            d=entry["d"],
            cx=entry["cx"],
            cy=entry["cy"],
            inset=entry.get("inset", False),
        )
        (regions if shape.d else dots).append(shape)
    return MapLayers(context=tuple(context), regions=tuple(regions), dots=tuple(dots))


def destination_groups(tool: MapToolSpec) -> tuple[DestinationGroup, ...]:
    """Checklist sections in first-seen order, each sorted by name."""
    grouped: dict[str, list[DestinationItem]] = {}
    for item in tool.destinations:
        grouped.setdefault(item.group, []).append(item)
    return tuple(
        DestinationGroup(
            name=name,
            items=tuple(sorted(items, key=lambda item: item.name)),
            mode_counts=tuple(
                sum(item.code in mode.codes for item in items) for mode in tool.modes
            ),
        )
        for name, items in grouped.items()
    )


def related_tools(tool: MapToolSpec) -> tuple[MapToolSpec, ...]:
    return tuple(MAP_TOOLS_BY_SLUG[slug] for slug in tool.related_tool_slugs)


def build_map_tool_config(tool: MapToolSpec) -> dict[str, Any]:
    """The JSON visited-map.js boots from."""
    return {
        "slug": tool.slug,
        "title": tool.name,
        "storageKey": tool.storage_key,
        "defaultModeId": tool.default_mode_id,
        "modes": [
            {
                "id": mode.id,
                "label": mode.label,
                "shortLabel": mode.short_label,
                "description": mode.description,
                "codes": sorted(mode.codes),
            }
            for mode in tool.modes
        ],
        "destinations": {
            item.code: {"name": item.name, "group": item.group, "rarity": item.rarity}
            for item in tool.destinations
        },
        "stats": "us_states" if tool.is_us_map else "countries",
        "usRegionGroups": list(US_CENSUS_REGIONS) if tool.is_us_map else [],
        "percentileBands": [list(band) for band in TRAVELER_PERCENTILE_BANDS],
    }


# ---------------------------------------------------------------------------
# SEO and structured data
# ---------------------------------------------------------------------------

TOOLS_INDEX_SEO_TITLE = "Free Travel Maps: Countries & US States Visited"
TOOLS_INDEX_DESCRIPTION = (
    "Free interactive maps to color in the countries and US states you've visited."
    " Count your total, compare by region and download a PNG. No signup."
)


def build_tools_index_seo(base_url: str) -> SEOContext:
    return SEOContext(
        title=f"{TOOLS_INDEX_SEO_TITLE} - Atlasi",
        description=TOOLS_INDEX_DESCRIPTION,
        canonical_url=f"{base_url}{TOOLS_PATH}",
        og_title=TOOLS_INDEX_SEO_TITLE,
        og_description=TOOLS_INDEX_DESCRIPTION,
        og_image=f"{base_url}{DEFAULT_OG_IMAGE_PATH}",
        og_type="website",
    )


def build_tools_index_structured_data(base_url: str) -> dict[str, Any]:
    """@graph of Organization + CollectionPage + ItemList + BreadcrumbList."""
    index_url = f"{base_url}{TOOLS_PATH}"
    collection: dict[str, Any] = {
        "@type": "CollectionPage",
        "@id": f"{index_url}#collection",
        "url": index_url,
        "name": TOOLS_INDEX_SEO_TITLE,
        "description": TOOLS_INDEX_DESCRIPTION,
        "publisher": {"@id": f"{base_url}/#organization"},
        "inLanguage": "en-US",
    }
    item_list: dict[str, Any] = {
        "@type": "ItemList",
        "numberOfItems": len(MAP_TOOLS),
        "itemListElement": [
            {
                "@type": "ListItem",
                "position": index,
                "url": f"{base_url}{tool.path}",
                "name": tool.name,
            }
            for index, tool in enumerate(MAP_TOOLS, start=1)
        ],
    }
    return {
        "@context": "https://schema.org",
        "@graph": [
            build_organization(base_url),
            collection,
            item_list,
            build_breadcrumbs([("Home", base_url), ("Free Maps", index_url)]),
        ],
    }


def build_map_tool_seo(tool: MapToolSpec, base_url: str) -> SEOContext:
    return SEOContext(
        title=f"{tool.seo_title} - Atlasi",
        description=tool.meta_description,
        canonical_url=f"{base_url}{tool.path}",
        og_title=tool.seo_title,
        og_description=tool.meta_description,
        og_image=f"{base_url}{DEFAULT_OG_IMAGE_PATH}",
        og_type="website",
    )


def build_map_tool_structured_data(tool: MapToolSpec, base_url: str) -> dict[str, Any]:
    """@graph of Organization + WebApplication + BreadcrumbList + FAQPage."""
    canonical = f"{base_url}{tool.path}"
    application: dict[str, Any] = {
        "@type": "WebApplication",
        "@id": f"{canonical}#app",
        "url": canonical,
        "name": tool.name,
        "description": tool.meta_description,
        "applicationCategory": "TravelApplication",
        "operatingSystem": "Any",
        "browserRequirements": "Requires JavaScript",
        "isAccessibleForFree": True,
        "offers": {"@type": "Offer", "price": "0", "priceCurrency": "USD"},
        "publisher": {"@id": f"{base_url}/#organization"},
        "dateModified": tool.updated.isoformat(),
        "inLanguage": "en-US",
    }
    faq_page = build_faq_page(list(tool.faqs))
    faq_page["@id"] = f"{canonical}#faq"
    return {
        "@context": "https://schema.org",
        "@graph": [
            build_organization(base_url),
            application,
            build_breadcrumbs(
                [
                    ("Home", base_url),
                    ("Free Maps", f"{base_url}{TOOLS_PATH}"),
                    (tool.short_name, canonical),
                ]
            ),
            faq_page,
        ],
    }
