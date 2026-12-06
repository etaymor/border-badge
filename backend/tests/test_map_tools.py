"""Tests for the free visited-map tools under /tools."""

import json
import re
import xml.etree.ElementTree as ET
from functools import cache
from pathlib import Path
from unittest.mock import AsyncMock, patch

import pytest
from fastapi.testclient import TestClient
from httpx import Response
from markupsafe import escape

from app.api import tools
from app.core.config import get_settings
from app.core.map_tools import (
    COUNTRIES_228,
    MAP_TOOLS,
    MAP_TOOLS_BY_SLUG,
    US_DESTINATIONS,
    build_map_tool_structured_data,
    build_tools_index_seo,
    build_tools_index_structured_data,
    estimate_traveler_percentile,
    get_map_geometry,
)
from app.main import STATIC_DIR, app

REPO_ROOT = Path(__file__).resolve().parents[2]
SEED_FILE = REPO_ROOT / "supabase" / "seed" / "countries.sql"
RARITY_FILE = REPO_ROOT / "mobile" / "src" / "constants" / "countryRarity.ts"
BLOG_DIR = REPO_ROOT / "backend" / "app" / "content" / "blog"

SLUGS = [tool.slug for tool in MAP_TOOLS]


def seed_countries() -> list[tuple[str, str, str, str, str]]:
    sql = SEED_FILE.read_text(encoding="utf-8")
    return re.findall(
        r"^\('([A-Z]{2})', '([^']+)', '([^']+)', '([^']+)', '([a-z_]+)'\)",
        sql,
        re.MULTILINE,
    )


def extract_json_ld(html: str) -> dict:
    match = re.search(
        r'<script type="application/ld\+json" nonce="[^"]+">(.*?)</script>',
        html,
        re.DOTALL,
    )
    assert match, "no nonced JSON-LD block found"
    return json.loads(match.group(1))


def extract_map_config(html: str) -> dict:
    match = re.search(
        r'<script type="application/json" id="map-tool-config" nonce="[^"]+">'
        r"(.*?)</script>",
        html,
        re.DOTALL,
    )
    assert match, "no nonced map config block found"
    return json.loads(match.group(1))


# ---------------------------------------------------------------------------
# Destination data
# ---------------------------------------------------------------------------


def test_countries_match_the_seed_exactly() -> None:
    expected = seed_countries()
    assert len(expected) == 228
    actual = [
        (item.code, item.name, item.region, item.group, item.recognition)
        for item in COUNTRIES_228
    ]
    assert actual == expected


def test_country_rarity_matches_the_mobile_app() -> None:
    source = RARITY_FILE.read_text(encoding="utf-8")
    block = source.split("export const COUNTRY_RARITY")[1].split("};")[0]
    rarity = {
        code: int(score)
        for code, score in re.findall(r"^\s+([A-Z]{2}): (\d+),", block, re.MULTILINE)
    }
    default = int(re.search(r"DEFAULT_RARITY = (\d+)", source).group(1))
    for item in COUNTRIES_228:
        assert item.rarity == rarity.get(item.code, default), item.code


def test_us_destinations_cover_states_dc_and_territories() -> None:
    by_recognition: dict[str, set[str]] = {}
    for item in US_DESTINATIONS:
        by_recognition.setdefault(item.recognition, set()).add(item.code)
    assert len(by_recognition["state"]) == 50
    assert by_recognition["federal_district"] == {"DC"}
    assert by_recognition["territory"] == {"PR", "VI", "GU", "AS", "MP"}
    census = {item.group for item in US_DESTINATIONS if item.recognition == "state"}
    assert census == {"Northeast", "Midwest", "South", "West"}


@pytest.mark.parametrize(
    ("count", "percentile"),
    [
        (0, 80),
        (3, 80),
        (4, 60),
        (7, 60),
        (8, 40),
        (15, 40),
        (16, 20),
        (30, 20),
        (31, 10),
        (50, 10),
        (51, 5),
        (80, 5),
        (81, 2),
        (120, 2),
        (121, 1),
        (228, 1),
    ],
)
def test_traveler_percentile_matches_the_app_bands(count: int, percentile: int) -> None:
    assert estimate_traveler_percentile(count) == percentile


# ---------------------------------------------------------------------------
# Tool registry
# ---------------------------------------------------------------------------

EXPECTED_MODE_COUNTS = {
    "countries-visited-map": {"atlasi228": 228, "un195": 195},
    "us-states-visited-map": {"states50": 50, "states56": 56},
    "europe-countries-visited-map": {"all": 51, "un": 44},
    "asia-countries-visited-map": {"all": 52, "un": 48},
    "africa-countries-visited-map": {"all": 55, "un": 54},
    "caribbean-islands-visited-map": {"all": 25, "un": 13},
    "south-america-countries-visited-map": {"all": 14, "un": 12},
    "central-america-countries-visited-map": {"all": 7},
    "oceania-countries-visited-map": {"all": 18, "un": 14},
}


def test_registry_has_the_nine_tools() -> None:
    assert set(MAP_TOOLS_BY_SLUG) == set(EXPECTED_MODE_COUNTS)
    assert [t.slug for t in MAP_TOOLS if t.is_flagship] == [
        "countries-visited-map",
        "us-states-visited-map",
    ]


@pytest.mark.parametrize("slug", SLUGS)
def test_modes_count_the_right_places(slug: str) -> None:
    tool = MAP_TOOLS_BY_SLUG[slug]
    destination_codes = {item.code for item in tool.destinations}
    assert {m.id: len(m.codes) for m in tool.modes} == EXPECTED_MODE_COUNTS[slug]
    assert tool.default_mode.id == tool.default_mode_id
    assert max(tool.modes, key=lambda m: len(m.codes)).codes == destination_codes


def test_un195_is_members_plus_observers() -> None:
    un195 = next(
        m for m in MAP_TOOLS_BY_SLUG["countries-visited-map"].modes if m.id == "un195"
    )
    assert {"VA", "PS"} <= un195.codes
    assert not {"TW", "XK", "HK", "PR", "XS"} & un195.codes


def test_country_maps_share_one_storage_key() -> None:
    keys = {t.storage_key for t in MAP_TOOLS if not t.is_us_map}
    assert keys == {"atlasi_visited_countries_v1"}
    assert MAP_TOOLS_BY_SLUG["us-states-visited-map"].storage_key == (
        "atlasi_visited_us_states_v1"
    )


# ---------------------------------------------------------------------------
# Geometry
# ---------------------------------------------------------------------------


def _inside(view_box: str, x: float, y: float) -> bool:
    vx, vy, vw, vh = (float(part) for part in view_box.split())
    return vx <= x <= vx + vw and vy <= y <= vy + vh


def _overlaps(view_box: str, bbox: list[float]) -> bool:
    vx, vy, vw, vh = (float(part) for part in view_box.split())
    return not (bbox[2] < vx or bbox[0] > vx + vw or bbox[3] < vy or bbox[1] > vy + vh)


@pytest.mark.parametrize("slug", SLUGS)
def test_every_destination_is_drawn_inside_its_view(slug: str) -> None:
    """Each place renders as a polygon or a dot, visible in the tool's frame."""
    tool = MAP_TOOLS_BY_SLUG[slug]
    paths = get_map_geometry(tool.dataset_kind)["paths"]
    for item in tool.destinations:
        entry = paths[item.code]
        assert isinstance(entry["cx"], int | float), item.code
        assert isinstance(entry["cy"], int | float), item.code
        if entry["d"]:
            assert entry["d"].startswith("M"), item.code
            assert _overlaps(tool.view_box, entry["bbox"]), item.code
        else:
            assert _inside(tool.view_box, entry["cx"], entry["cy"]), item.code


def test_world_geometry_covers_all_228_codes() -> None:
    for kind in ("world", "pacific"):
        paths = get_map_geometry(kind)["paths"]
        assert set(paths) == {item.code for item in COUNTRIES_228}


def test_france_and_french_guiana_are_separate_shapes() -> None:
    """Natural Earth draws French Guiana inside France's multipolygon."""
    paths = get_map_geometry("world")["paths"]
    france, guiana = paths["FR"]["bbox"], paths["GF"]["bbox"]
    assert guiana[2] < france[0]


# ---------------------------------------------------------------------------
# SEO
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("slug", SLUGS)
def test_tool_fits_search_result_limits(slug: str) -> None:
    tool = MAP_TOOLS_BY_SLUG[slug]
    assert len(f"{tool.seo_title} - Atlasi") <= 62
    assert 50 <= len(tool.meta_description) <= 160
    assert 4 <= len(tool.faqs) <= 5
    for faq in tool.faqs:
        assert set(faq) == {"question", "answer"}
        assert faq["question"] and faq["answer"]


def test_index_fits_search_result_limits() -> None:
    seo = build_tools_index_seo("https://atlasi.app")
    assert len(seo.title) <= 62
    assert 50 <= len(seo.description) <= 160


def test_faq_questions_are_unique_across_tools() -> None:
    questions = [faq["question"] for tool in MAP_TOOLS for faq in tool.faqs]
    assert len(questions) == len(set(questions))


@pytest.mark.parametrize("slug", SLUGS)
def test_related_links_resolve(slug: str) -> None:
    tool = MAP_TOOLS_BY_SLUG[slug]
    assert tool.related_tool_slugs
    for other in tool.related_tool_slugs:
        assert other in MAP_TOOLS_BY_SLUG and other != slug
    for post in tool.related_blog_slugs:
        assert (BLOG_DIR / f"{post}.md").is_file(), post


def test_index_structured_data() -> None:
    graph = build_tools_index_structured_data("https://atlasi.app")["@graph"]
    types = [node["@type"] for node in graph]
    assert types == ["Organization", "CollectionPage", "ItemList", "BreadcrumbList"]
    item_list = graph[2]
    assert item_list["numberOfItems"] == 9
    assert [i["url"] for i in item_list["itemListElement"]] == [
        f"https://atlasi.app/tools/{slug}" for slug in SLUGS
    ]
    crumbs = graph[3]["itemListElement"]
    assert [c["name"] for c in crumbs] == ["Home", "Free Maps"]
    assert "item" not in crumbs[-1]


@pytest.mark.parametrize("slug", SLUGS)
def test_tool_structured_data(slug: str) -> None:
    tool = MAP_TOOLS_BY_SLUG[slug]
    graph = build_map_tool_structured_data(tool, "https://atlasi.app")["@graph"]
    assert [node["@type"] for node in graph] == [
        "Organization",
        "WebApplication",
        "BreadcrumbList",
        "FAQPage",
    ]
    application = graph[1]
    assert application["url"] == f"https://atlasi.app/tools/{slug}"
    assert application["offers"]["price"] == "0"
    assert application["publisher"]["@id"] == graph[0]["@id"]
    crumbs = graph[2]["itemListElement"]
    assert [c["name"] for c in crumbs] == ["Home", "Free Maps", tool.short_name]
    assert crumbs[1]["item"] == "https://atlasi.app/tools"
    assert "item" not in crumbs[-1]
    assert len(graph[3]["mainEntity"]) == len(tool.faqs)


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------


@cache
def _client() -> TestClient:
    return TestClient(app)


@cache
def _get(path: str) -> Response:
    """Each page is fetched once per run; the routes are rate limited."""
    return _client().get(path)


def test_index_renders_every_tool() -> None:
    response = _get("/tools")
    assert response.status_code == 200
    assert response.headers["Cache-Control"].startswith("public")
    for tool in MAP_TOOLS:
        assert f'href="/tools/{tool.slug}"' in response.text
    graph = extract_json_ld(response.text)["@graph"]
    assert "CollectionPage" in [node["@type"] for node in graph]


@pytest.mark.parametrize("slug", SLUGS)
def test_tool_page_renders(slug: str) -> None:
    tool = MAP_TOOLS_BY_SLUG[slug]
    response = _get(f"/tools/{slug}")
    assert response.status_code == 200
    assert "text/html" in response.headers["content-type"]
    assert response.headers["Cache-Control"] == tools.TOOLS_CACHE_CONTROL
    base = get_settings().base_url.rstrip("/")
    assert f'rel="canonical" href="{base}/tools/{slug}"' in response.text
    assert f"<title>{escape(tool.seo_title)} - Atlasi</title>" in response.text
    assert 'name="robots"' not in response.text
    assert f'data-track-location="{tool.cta_location}"' in response.text


@pytest.mark.parametrize("slug", SLUGS)
def test_every_destination_is_clickable_and_listed(slug: str) -> None:
    tool = MAP_TOOLS_BY_SLUG[slug]
    text = _get(f"/tools/{slug}").text
    shapes = set(
        re.findall(
            r'<(?:path|circle) class="map-(?:region|dot)" data-code="(\w+)"', text
        )
    )
    rows = re.findall(r'<li class="checklist-row" data-code="(\w+)"', text)
    expected = {item.code for item in tool.destinations}
    assert shapes == expected
    assert sorted(rows) == sorted(expected)


@pytest.mark.parametrize("slug", SLUGS)
def test_tool_page_boots_the_script_with_its_config(slug: str) -> None:
    tool = MAP_TOOLS_BY_SLUG[slug]
    text = _get(f"/tools/{slug}").text
    config = extract_map_config(text)
    assert config["storageKey"] == tool.storage_key
    assert config["defaultModeId"] == tool.default_mode_id
    assert set(config["destinations"]) == {item.code for item in tool.destinations}
    assert "js/visited-map.js" in text


@pytest.mark.parametrize("slug", SLUGS)
def test_faq_accordion_matches_structured_data(slug: str) -> None:
    text = _get(f"/tools/{slug}").text
    faq = next(
        node for node in extract_json_ld(text)["@graph"] if node["@type"] == "FAQPage"
    )
    assert text.count('<details class="faq-item">') == len(faq["mainEntity"])


@pytest.mark.parametrize("slug", SLUGS)
def test_visible_breadcrumb_matches_structured_data(slug: str) -> None:
    tool = MAP_TOOLS_BY_SLUG[slug]
    text = _get(f"/tools/{slug}").text
    assert '<a href="/tools">Free Maps</a>' in text
    assert f'<span aria-current="page">{tool.short_name}</span>' in text


@pytest.mark.parametrize("path", ["/tools", *[f"/tools/{slug}" for slug in SLUGS]])
def test_pages_obey_the_strict_csp(path: str) -> None:
    """style-src has no 'unsafe-inline' and a nonce cannot cover an attribute,
    so an inline style would be dropped by the browser. base.html's Maps nonce
    donor must stay the only <style> element."""
    response = _get(path)
    text = response.text
    assert re.search(r"\sstyle\s*=", text) is None
    assert text.count("<style") == 1
    for tag in re.findall(r"<script\b[^>]*>", text):
        assert "nonce=" in tag, tag
    csp = response.headers["Content-Security-Policy"]
    assert "'unsafe-inline'" not in csp


def test_us_map_shows_regions_instead_of_rank() -> None:
    text = _get("/tools/us-states-visited-map").text
    assert 'data-stat="regions"' in text
    assert 'data-stat="rank"' not in text
    assert text.count('class="map-inset-label"') == 5
    world = _get("/tools/countries-visited-map").text
    assert 'data-stat="rank"' in world
    assert 'data-stat="rarest"' in world


def test_regional_map_draws_neighbours_as_context() -> None:
    text = _get("/tools/europe-countries-visited-map").text
    assert text.count('class="map-context-land"') > 0
    world = _get("/tools/countries-visited-map").text
    # Only Natural Earth's untracked shapes (W. Sahara, French Southern Lands,
    # New Caledonia) are context on the world map.
    assert world.count('class="map-context-land"') == 3


def test_unknown_tool_returns_html_404_and_is_not_cached() -> None:
    response = _get("/tools/does-not-exist")
    assert response.status_code == 404
    assert "text/html" in response.headers["content-type"]
    assert response.headers["Cache-Control"] == "no-store"
    assert 'content="noindex"' in response.text
    for tool in MAP_TOOLS:
        assert f'href="/tools/{tool.slug}"' in response.text


# ---------------------------------------------------------------------------
# Integration: redirects, sitemap, robots, llms, nav, compiled CSS
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("path", ["/tools/", "/tools/countries-visited-map/"])
def test_tools_trailing_slash_redirects(path: str) -> None:
    response = _client().get(path, follow_redirects=False)
    assert response.status_code == 301
    location = response.headers["location"].split("?", 1)[0]
    assert location.endswith(path.rstrip("/"))


def test_sitemap_includes_all_tools_with_lastmod() -> None:
    mock_db = AsyncMock()
    mock_db.get.return_value = []
    with patch("app.api.public.get_supabase_client", return_value=mock_db):
        response = _client().get("/sitemap.xml")

    assert response.status_code == 200
    assert mock_db.get.call_count == 2
    root = ET.fromstring(response.text)
    ns = {"sm": "http://www.sitemaps.org/schemas/sitemap/0.9"}
    urls = {
        el.find("sm:loc", ns).text: el.find("sm:lastmod", ns)
        for el in root.findall("sm:url", ns)
    }

    assert any(loc.endswith("/tools") and lm is not None for loc, lm in urls.items())
    for tool in MAP_TOOLS:
        matches = [
            lm for loc, lm in urls.items() if loc.endswith(f"/tools/{tool.slug}")
        ]
        assert matches and matches[0] is not None, tool.slug


def test_robots_and_llms_list_tools() -> None:
    robots = _client().get("/robots.txt").text
    assert "Allow: /tools" in robots

    llms = _client().get("/llms.txt").text
    assert "/tools/countries-visited-map" in llms
    assert "/tools/us-states-visited-map" in llms


def test_nav_and_footer_link_to_maps() -> None:
    landing = _client().get("/").text
    assert 'href="/tools/countries-visited-map"' in landing
    assert 'href="/tools/us-states-visited-map"' in landing

    privacy = _client().get("/privacy").text
    assert 'href="/tools/countries-visited-map"' in privacy
    assert 'href="/tools/us-states-visited-map"' in privacy


def test_compiled_css_includes_tool_rules() -> None:
    for name in ("styles.css", "styles.min.css"):
        compiled = (STATIC_DIR / "css" / name).read_text(encoding="utf-8")
        assert ".visited-map-svg" in compiled, f"{name} is stale; run npm run css:build"
        assert ".tool-card" in compiled, f"{name} is stale; run npm run css:build"
