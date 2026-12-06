"""Tests for the public blog routes."""

import html as html_lib
import json
import re

import pytest
from fastapi.testclient import TestClient

from app.core.blog import get_registry
from app.core.config import get_settings
from app.core.seo import (
    build_blog_category_seo,
    build_blog_post_seo,
    build_blog_post_structured_data,
)
from app.schemas.blog import BLOG_CATEGORIES


@pytest.fixture
def registry():
    return get_registry()


def extract_json_ld(html: str) -> dict:
    match = re.search(
        r'<script type="application/ld\+json" nonce="[^"]+">(.*?)</script>',
        html,
        re.DOTALL,
    )
    assert match, "no nonced JSON-LD block found"
    return json.loads(match.group(1))


# ---------------------------------------------------------------------------
# Index and category
# ---------------------------------------------------------------------------


def test_blog_index_lists_every_post(client: TestClient, registry) -> None:
    response = client.get("/blog")
    assert response.status_code == 200
    assert "text/html" in response.headers["content-type"]
    for post in registry.posts:
        # Titles contain "&", which Jinja autoescapes.
        assert html_lib.escape(post.title) in response.text
        assert f'href="/blog/{post.slug}"' in response.text


def test_blog_index_is_cacheable(client: TestClient) -> None:
    assert "public" in client.get("/blog").headers["Cache-Control"]


def test_blog_index_structured_data(client: TestClient, registry) -> None:
    graph = extract_json_ld(client.get("/blog").text)["@graph"]
    types = {node["@type"] for node in graph}
    assert {"Organization", "Blog", "ItemList", "BreadcrumbList"} == types
    item_list = next(n for n in graph if n["@type"] == "ItemList")
    assert item_list["numberOfItems"] == len(registry.posts)


def test_blog_index_og_type_is_website(client: TestClient) -> None:
    """An index is a collection; tagging it `article` mis-signals to scrapers."""
    assert 'og:type" content="website"' in client.get("/blog").text


def test_category_page_lists_only_that_category(client: TestClient, registry) -> None:
    response = client.get("/blog/category/comparisons")
    assert response.status_code == 200
    for post in registry.posts:
        if post.category == "comparisons":
            assert html_lib.escape(post.title) in response.text


def test_unknown_category_returns_html_404(client: TestClient) -> None:
    response = client.get("/blog/category/nonsense")
    assert response.status_code == 404
    assert "text/html" in response.headers["content-type"]


def test_bare_category_path_404s(client: TestClient) -> None:
    """`/blog/category` matches /blog/{slug}; the reserved-slug guard makes a
    post named `category.md` impossible, so this must 404."""
    assert client.get("/blog/category").status_code == 404


# ---------------------------------------------------------------------------
# Posts
# ---------------------------------------------------------------------------


def test_post_renders(client: TestClient, registry) -> None:
    post = registry.posts[0]
    response = client.get(f"/blog/{post.slug}")
    assert response.status_code == 200
    assert html_lib.escape(post.title) in response.text


def test_every_post_funnels_to_the_app_store(client: TestClient, registry) -> None:
    """The conversion job of the blog is a store download. Header, footer, and
    both in-page CTAs (under the title and after the FAQs) must point at the
    configured App Store URL, and the in-article {{APP_STORE_URL}} token must
    already have been substituted."""
    store = get_settings().app_store_url
    assert "/id6757568311" in store
    for post in registry.posts:
        text = client.get(f"/blog/{post.slug}").text
        assert store in text, post.slug
        assert 'data-track-location="blog_post_cta_mid"' in text
        assert 'data-track-location="blog_post_cta"' in text
        assert text.count("passport-home.webp") == 2
        assert text.count("Download Free on iOS") == 2
        assert "{{APP_STORE_URL}}" not in text


def test_mid_cta_renders_before_the_article_body(client: TestClient, registry) -> None:
    """The passport screenshot has to appear before the long article, not only
    after the FAQs. Most readers never reach the bottom."""
    text = client.get(f"/blog/{registry.posts[0].slug}").text
    mid = text.index('data-track-location="blog_post_cta_mid"')
    body = text.index('class="article-body"')
    end = text.index('data-track-location="blog_post_cta"')
    assert mid < body < end


def test_post_has_canonical_and_article_og_type(client: TestClient, registry) -> None:
    post = registry.posts[0]
    text = client.get(f"/blog/{post.slug}").text
    base = get_settings().base_url.rstrip("/")
    assert f'rel="canonical" href="{base}/blog/{post.slug}"' in text
    assert 'og:type" content="article"' in text


def test_post_structured_data(client: TestClient, registry) -> None:
    post = registry.posts[0]
    text = client.get(f"/blog/{post.slug}").text
    graph = extract_json_ld(text)["@graph"]
    types = [node["@type"] for node in graph]
    assert types == ["Organization", "BlogPosting", "BreadcrumbList", "FAQPage"]

    posting = graph[1]
    assert posting["datePublished"] == post.published.isoformat()
    assert posting["wordCount"] == post.word_count
    assert posting["author"]["@id"] == posting["publisher"]["@id"] == graph[0]["@id"]

    breadcrumbs = graph[2]["itemListElement"]
    assert [b["position"] for b in breadcrumbs] == [1, 2, 3, 4]
    assert [b["name"] for b in breadcrumbs] == [
        "Home",
        "Blog",
        post.category_label,
        post.title,
    ]
    assert breadcrumbs[1]["item"].endswith("/blog")
    assert "item" not in breadcrumbs[-1]
    assert f'aria-current="page">{html_lib.escape(post.title)}</span>' in text
    assert "By Atlasi" in text


def test_post_faq_accordion_matches_structured_data(
    client: TestClient, registry
) -> None:
    post = registry.posts[0]
    text = client.get(f"/blog/{post.slug}").text
    assert text.count('<details class="faq-item">') == len(post.faqs)


def test_unknown_post_returns_html_404_and_is_not_cached(
    client: TestClient,
) -> None:
    response = client.get("/blog/does-not-exist")
    assert response.status_code == 404
    assert "text/html" in response.headers["content-type"]
    # A cached 404 would outlive the deploy that adds the post.
    assert response.headers["Cache-Control"] == "no-store"


def test_trailing_slash_redirects(client: TestClient, registry) -> None:
    response = client.get(f"/blog/{registry.posts[0].slug}/", follow_redirects=False)
    assert response.status_code == 301
    path = response.headers["location"].split("?", 1)[0]
    assert not path.endswith("/")


def test_blog_index_trailing_slash_is_301(client: TestClient) -> None:
    response = client.get("/blog/", follow_redirects=False)
    assert response.status_code == 301
    location = response.headers["location"]
    path = location.split("?", 1)[0]
    assert path.endswith("/blog")
    assert not path.endswith("/blog/")


def test_share_like_trailing_slash_is_301(client: TestClient) -> None:
    response = client.get("/l/best-places-to-visit-abc123/", follow_redirects=False)
    assert response.status_code == 301
    path = response.headers["location"].split("?", 1)[0]
    assert path.endswith("/l/best-places-to-visit-abc123")
    assert not path.endswith("/")


# ---------------------------------------------------------------------------
# CSP
# ---------------------------------------------------------------------------


def test_post_has_no_inline_style_attributes(client: TestClient, registry) -> None:
    """style-src has no 'unsafe-inline' and a nonce cannot apply to an
    attribute, so any inline style would be refused by the browser."""
    text = client.get(f"/blog/{registry.posts[0].slug}").text
    assert re.search(r"\sstyle\s*=", text) is None


def test_post_scripts_all_carry_a_nonce(client: TestClient, registry) -> None:
    text = client.get(f"/blog/{registry.posts[0].slug}").text
    for tag in re.findall(r"<script\b[^>]*>", text):
        assert "nonce=" in tag


def test_blog_gets_the_strict_csp(client: TestClient) -> None:
    """/blog must not match SHARE_ROUTE_PREFIXES and inherit the relaxed
    Maps policy."""
    csp = client.get("/blog").headers["Content-Security-Policy"]
    assert "'unsafe-inline'" not in csp
    assert "'unsafe-eval'" not in csp


# ---------------------------------------------------------------------------
# robots.txt / sitemap.xml
# ---------------------------------------------------------------------------


def test_robots_allows_blog_and_blocks_redirects(client: TestClient) -> None:
    text = client.get("/robots.txt").text
    assert "Allow: /blog" in text
    assert "/llms.txt" in text

    groups: dict[str, str] = {}
    for chunk in text.split("User-agent: "):
        if not chunk.strip():
            continue
        agent, _, body = chunk.partition("\n")
        groups[agent.strip()] = body

    # A named group does not inherit rules from `*`, so each group needs both
    # the public allow and the private-path exclusions.
    for agent in ("*", "GPTBot", "ClaudeBot", "PerplexityBot", "Google-Extended"):
        body = groups[agent]
        assert "Allow: /" in body
        assert "Disallow: /o/" in body
        assert "Disallow: /unsubscribe/" in body
    assert "Disallow: /blog" not in text
    assert "Disallow: /l/" not in text
    assert "Disallow: /t/" not in text


def test_llms_txt_lists_ranking_guides(client: TestClient) -> None:
    text = client.get("/llms.txt").text
    assert text.startswith("# Atlasi")
    assert "228 countries and territories" in text
    assert "/blog/best-apps-to-track-countries-visited" in text
    assert "/blog/best-polarsteps-alternatives" in text
    assert "/blog/does-a-layover-count-as-visiting-a-country" in text
    assert "text/plain" in client.get("/llms.txt").headers["content-type"]


# ---------------------------------------------------------------------------
# SEO builders
# ---------------------------------------------------------------------------


def test_post_seo_falls_back_to_shared_og_image(registry) -> None:
    post = registry.posts[0]
    assert post.meta.cover is None
    seo = build_blog_post_seo(post, "https://atlasi.app")
    assert seo.og_image == "https://atlasi.app/static/images/screens/og-image.png"
    assert seo.og_type == "article"


def test_faq_page_omitted_when_post_has_no_faqs(registry) -> None:
    post = registry.posts[0]
    stripped = post.meta.model_copy(update={"faqs": []})
    bare = type(post)(
        slug=post.slug,
        meta=stripped,
        html=post.html,
        toc=post.toc,
        word_count=post.word_count,
    )
    graph = build_blog_post_structured_data(bare, "https://atlasi.app")["@graph"]
    assert "FAQPage" not in [node["@type"] for node in graph]


def test_category_seo_canonical(registry) -> None:
    seo = build_blog_category_seo("guides", "https://atlasi.app")
    assert seo.canonical_url == "https://atlasi.app/blog/category/guides"


def test_unknown_category_seo_raises() -> None:
    with pytest.raises(KeyError):
        build_blog_category_seo("nonsense", "https://atlasi.app")


def test_all_categories_have_labels_and_descriptions() -> None:
    for slug, (label, description) in BLOG_CATEGORIES.items():
        assert slug and label and description
