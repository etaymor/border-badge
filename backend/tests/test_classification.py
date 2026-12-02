"""Tests for traveler classification endpoint."""

import json
from unittest.mock import AsyncMock, MagicMock, patch

from fastapi.testclient import TestClient

from app.api.classification import (
    generate_fallback_traveler_type,
    validate_llm_response,
)
from app.core.llm_utils import CODE_FENCE_PATTERN
from app.core.security import AuthUser, get_current_user
from app.main import app

from .conftest import mock_auth_dependency

# ============================================================================
# Unit Tests for validate_llm_response
# ============================================================================


def test_validate_llm_response_valid() -> None:
    """Test validation passes for valid LLM response."""
    result = validate_llm_response(
        {
            "traveler_type": "Island Hopper",
            "signature_country": "Japan",
            "confidence": 0.85,
            "rationale_short": "Loves islands",
        },
        ["Japan", "Thailand", "Indonesia"],
    )
    assert result is not None
    assert result["traveler_type"] == "Island Hopper"
    assert result["signature_country"] == "Japan"
    assert result["confidence"] == 0.85


def test_validate_llm_response_missing_traveler_type() -> None:
    """Test validation fails when traveler_type is missing."""
    result = validate_llm_response(
        {
            "signature_country": "Japan",
            "confidence": 0.85,
        },
        ["Japan"],
    )
    assert result is None


def test_validate_llm_response_missing_signature_country() -> None:
    """Test validation fails when signature_country is missing."""
    result = validate_llm_response(
        {
            "traveler_type": "Explorer",
            "confidence": 0.85,
        },
        ["Japan"],
    )
    assert result is None


def test_validate_llm_response_invalid_signature_country() -> None:
    """Test validation fails when signature_country not in valid list."""
    result = validate_llm_response(
        {
            "traveler_type": "Explorer",
            "signature_country": "Atlantis",
            "confidence": 0.85,
        },
        ["Japan", "France"],
    )
    assert result is None


def test_validate_llm_response_clamps_confidence_above_one() -> None:
    """Test that confidence values > 1 are clamped to 1.0."""
    result = validate_llm_response(
        {
            "traveler_type": "Explorer",
            "signature_country": "Japan",
            "confidence": 1.5,
        },
        ["Japan"],
    )
    assert result is not None
    assert result["confidence"] == 1.0


def test_validate_llm_response_clamps_confidence_below_zero() -> None:
    """Test that confidence values < 0 are clamped to 0.0."""
    result = validate_llm_response(
        {
            "traveler_type": "Explorer",
            "signature_country": "Japan",
            "confidence": -0.5,
        },
        ["Japan"],
    )
    assert result is not None
    assert result["confidence"] == 0.0


def test_validate_llm_response_clamps_extreme_confidence() -> None:
    """Test that extreme confidence values are clamped."""
    result = validate_llm_response(
        {
            "traveler_type": "Explorer",
            "signature_country": "Japan",
            "confidence": 999,
        },
        ["Japan"],
    )
    assert result is not None
    assert result["confidence"] == 1.0


def test_validate_llm_response_defaults_confidence() -> None:
    """Test that missing confidence defaults to 0.5."""
    result = validate_llm_response(
        {
            "traveler_type": "Explorer",
            "signature_country": "Japan",
        },
        ["Japan"],
    )
    assert result is not None
    assert result["confidence"] == 0.5


def test_validate_llm_response_handles_non_numeric_confidence() -> None:
    """Test that non-numeric confidence defaults to 0.5."""
    result = validate_llm_response(
        {
            "traveler_type": "Explorer",
            "signature_country": "Japan",
            "confidence": "high",
        },
        ["Japan"],
    )
    assert result is not None
    assert result["confidence"] == 0.5


def test_validate_llm_response_case_insensitive_country() -> None:
    """Test that country matching is case-insensitive."""
    result = validate_llm_response(
        {
            "traveler_type": "Explorer",
            "signature_country": "JAPAN",
            "confidence": 0.8,
        },
        ["Japan"],
    )
    assert result is not None
    assert result["signature_country"] == "JAPAN"


def test_validate_llm_response_defaults_rationale() -> None:
    """Test that missing rationale gets a default value."""
    result = validate_llm_response(
        {
            "traveler_type": "Explorer",
            "signature_country": "Japan",
            "confidence": 0.8,
        },
        ["Japan"],
    )
    assert result is not None
    assert result["rationale_short"] == "Classification based on travel patterns"


def test_validate_llm_response_rejects_non_dict() -> None:
    """Test that non-dict input is rejected."""
    result = validate_llm_response("not a dict", ["Japan"])  # type: ignore
    assert result is None


def test_validate_llm_response_rejects_non_string_traveler_type() -> None:
    """Test that non-string traveler_type is rejected."""
    result = validate_llm_response(
        {
            "traveler_type": 123,
            "signature_country": "Japan",
            "confidence": 0.8,
        },
        ["Japan"],
    )
    assert result is None


# ============================================================================
# Unit Tests for CODE_FENCE_PATTERN regex
# ============================================================================


def test_code_fence_pattern_plain_backticks() -> None:
    """Test regex handles plain ``` fences."""
    content = '```\n{"key": "value"}\n```'
    match = CODE_FENCE_PATTERN.match(content)
    assert match is not None
    assert match.group(1).strip() == '{"key": "value"}'


def test_code_fence_pattern_json_tag() -> None:
    """Test regex handles ```json fences."""
    content = '```json\n{"key": "value"}\n```'
    match = CODE_FENCE_PATTERN.match(content)
    assert match is not None
    assert match.group(1).strip() == '{"key": "value"}'


def test_code_fence_pattern_javascript_tag() -> None:
    """Test regex handles ```javascript fences."""
    content = '```javascript\n{"key": "value"}\n```'
    match = CODE_FENCE_PATTERN.match(content)
    assert match is not None
    assert match.group(1).strip() == '{"key": "value"}'


def test_code_fence_pattern_no_fence() -> None:
    """Test regex does not match plain JSON."""
    content = '{"key": "value"}'
    match = CODE_FENCE_PATTERN.match(content)
    assert match is None


def test_code_fence_pattern_multiline() -> None:
    """Test regex handles multiline JSON in fence."""
    content = '```json\n{\n  "key": "value",\n  "number": 42\n}\n```'
    match = CODE_FENCE_PATTERN.match(content)
    assert match is not None
    inner = match.group(1).strip()
    parsed = json.loads(inner)
    assert parsed["key"] == "value"
    assert parsed["number"] == 42


def test_code_fence_pattern_with_trailing_whitespace() -> None:
    """Test regex handles trailing whitespace after closing fence."""
    content = '```json\n{"key": "value"}\n```  \n'
    match = CODE_FENCE_PATTERN.match(content)
    assert match is not None
    assert match.group(1).strip() == '{"key": "value"}'


def test_code_fence_pattern_no_newline_before_close() -> None:
    """Test regex handles content directly before closing fence."""
    content = '```\n{"key": "value"}```'
    match = CODE_FENCE_PATTERN.match(content)
    assert match is not None
    assert match.group(1).strip() == '{"key": "value"}'


# ============================================================================
# Integration Tests for /classify/traveler endpoint
# ============================================================================


def test_classify_traveler_works_without_auth(
    client: TestClient,
    mock_supabase_client: AsyncMock,
) -> None:
    """Test that classification endpoint works without authentication (for onboarding)."""
    # Mock country lookup for anonymous requests
    mock_supabase_client.get.side_effect = [
        [{"code": "US", "name": "United States"}],  # get_country_names_by_codes
        [
            {
                "code": "US",
                "name": "United States",
                "region": "Americas",
                "subregion": "North America",
                "rarity_score": 1,
            }
        ],  # get_countries_with_regions
        [{"code": "US", "rarity_score": 1}],  # get_rarest_country_code
    ]

    with (
        patch(
            "app.api.classification.get_supabase_client",
            return_value=mock_supabase_client,
        ),
        patch("app.api.classification.get_settings") as mock_settings,
    ):
        mock_settings.return_value = MagicMock(openrouter_api_key=None)
        response = client.post(
            "/classify/traveler",
            json={"countries_visited": ["US"], "interest_tags": []},
        )

    assert response.status_code == 200
    data = response.json()
    # Should work and return a classification
    assert "traveler_type" in data
    assert "signature_country" in data


def test_classify_traveler_returns_fallback_without_api_key(
    client: TestClient,
    mock_supabase_client: AsyncMock,
    mock_user: AuthUser,
    auth_headers: dict[str, str],
) -> None:
    """Test fallback classification when OpenRouter API key not configured."""
    # Mock country lookup - now includes additional calls for smart fallback
    mock_supabase_client.get.side_effect = [
        [{"code": "JP", "name": "Japan"}],  # get_country_names_by_codes
        [
            {
                "code": "JP",
                "name": "Japan",
                "region": "Asia",
                "subregion": "Eastern Asia",
                "rarity_score": 5,
            }
        ],  # get_countries_with_regions
        [{"code": "JP", "rarity_score": 5}],  # get_rarest_country_code
    ]

    app.dependency_overrides[get_current_user] = mock_auth_dependency(mock_user)
    try:
        with (
            patch(
                "app.api.classification.get_supabase_client",
                return_value=mock_supabase_client,
            ),
            patch("app.api.classification.get_settings") as mock_settings,
        ):
            settings = MagicMock()
            settings.openrouter_api_key = ""  # No API key
            mock_settings.return_value = settings

            response = client.post(
                "/classify/traveler",
                headers=auth_headers,
                json={"countries_visited": ["JP"], "interest_tags": []},
            )

        assert response.status_code == 200
        data = response.json()
        # Smart fallback now returns creative type based on region
        assert data["traveler_type"] in [
            "Eastern Spirit",
            "Orient Express",
            "Silk Road Traveler",
            "World Curious",
        ]
        assert data["signature_country"] == "JP"
        assert data["confidence"] == 0.5  # Smart fallback confidence
    finally:
        app.dependency_overrides.clear()


def test_classify_traveler_invalid_country_codes(
    client: TestClient,
    mock_supabase_client: AsyncMock,
    mock_user: AuthUser,
    auth_headers: dict[str, str],
) -> None:
    """Test error when no valid country codes provided."""
    mock_supabase_client.get.return_value = []  # No countries found

    app.dependency_overrides[get_current_user] = mock_auth_dependency(mock_user)
    try:
        with patch(
            "app.api.classification.get_supabase_client",
            return_value=mock_supabase_client,
        ):
            response = client.post(
                "/classify/traveler",
                headers=auth_headers,
                json={"countries_visited": ["XX", "YY"], "interest_tags": []},
            )

        assert response.status_code == 400
        assert "No valid country codes" in response.json()["detail"]
    finally:
        app.dependency_overrides.clear()


def test_classify_traveler_empty_countries_list(
    client: TestClient,
    mock_user: AuthUser,
    auth_headers: dict[str, str],
) -> None:
    """Test validation error when countries_visited is empty."""
    app.dependency_overrides[get_current_user] = mock_auth_dependency(mock_user)
    try:
        response = client.post(
            "/classify/traveler",
            headers=auth_headers,
            json={"countries_visited": [], "interest_tags": []},
        )
        # Should fail Pydantic validation (min_length=1)
        assert response.status_code == 422
    finally:
        app.dependency_overrides.clear()


def test_classify_traveler_with_successful_llm_response(
    client: TestClient,
    mock_supabase_client: AsyncMock,
    mock_user: AuthUser,
    auth_headers: dict[str, str],
) -> None:
    """Test successful classification with LLM response."""
    # Mock country lookup
    mock_supabase_client.get.return_value = [{"code": "JP", "name": "Japan"}]

    # Mock LLM response
    mock_llm_response = MagicMock()
    mock_llm_response.status_code = 200
    mock_llm_response.json.return_value = {
        "choices": [
            {
                "message": {
                    "content": json.dumps(
                        {
                            "traveler_type": "Island Hopper",
                            "signature_country": "Japan",
                            "confidence": 0.9,
                            "rationale_short": "Loves islands",
                        }
                    )
                }
            }
        ]
    }

    app.dependency_overrides[get_current_user] = mock_auth_dependency(mock_user)
    try:
        with (
            patch(
                "app.api.classification.get_supabase_client",
                return_value=mock_supabase_client,
            ),
            patch("app.api.classification.get_settings") as mock_settings,
            patch("httpx.AsyncClient") as mock_client_class,
        ):
            settings = MagicMock()
            settings.openrouter_api_key = "test-key"
            settings.openrouter_model = "test-model"
            settings.base_url = "http://test.com"
            mock_settings.return_value = settings

            mock_client = AsyncMock()
            mock_client.__aenter__.return_value = mock_client
            mock_client.__aexit__.return_value = None
            mock_client.post.return_value = mock_llm_response
            mock_client_class.return_value = mock_client

            response = client.post(
                "/classify/traveler",
                headers=auth_headers,
                json={"countries_visited": ["JP"], "interest_tags": ["adventure"]},
            )

        assert response.status_code == 200
        data = response.json()
        assert data["traveler_type"] == "Island Hopper"
        assert data["signature_country"] == "JP"
        assert data["confidence"] == 0.9
    finally:
        app.dependency_overrides.clear()


def test_classify_traveler_handles_code_fenced_llm_response(
    client: TestClient,
    mock_supabase_client: AsyncMock,
    mock_user: AuthUser,
    auth_headers: dict[str, str],
) -> None:
    """Test that code-fenced LLM responses are parsed correctly."""
    mock_supabase_client.get.return_value = [{"code": "FR", "name": "France"}]

    # Mock LLM response with code fence
    mock_llm_response = MagicMock()
    mock_llm_response.status_code = 200
    mock_llm_response.json.return_value = {
        "choices": [
            {
                "message": {
                    "content": '```json\n{"traveler_type": "Euro Wanderer", "signature_country": "France", "confidence": 0.8, "rationale_short": "European focus"}\n```'
                }
            }
        ]
    }

    app.dependency_overrides[get_current_user] = mock_auth_dependency(mock_user)
    try:
        with (
            patch(
                "app.api.classification.get_supabase_client",
                return_value=mock_supabase_client,
            ),
            patch("app.api.classification.get_settings") as mock_settings,
            patch("httpx.AsyncClient") as mock_client_class,
        ):
            settings = MagicMock()
            settings.openrouter_api_key = "test-key"
            settings.openrouter_model = "test-model"
            settings.base_url = "http://test.com"
            mock_settings.return_value = settings

            mock_client = AsyncMock()
            mock_client.__aenter__.return_value = mock_client
            mock_client.__aexit__.return_value = None
            mock_client.post.return_value = mock_llm_response
            mock_client_class.return_value = mock_client

            response = client.post(
                "/classify/traveler",
                headers=auth_headers,
                json={"countries_visited": ["FR"], "interest_tags": []},
            )

        assert response.status_code == 200
        data = response.json()
        assert data["traveler_type"] == "Euro Wanderer"
        assert data["signature_country"] == "FR"
    finally:
        app.dependency_overrides.clear()


def test_classify_traveler_too_many_countries(
    client: TestClient,
    mock_user: AuthUser,
    auth_headers: dict[str, str],
) -> None:
    """Test validation error when too many countries are provided."""
    app.dependency_overrides[get_current_user] = mock_auth_dependency(mock_user)
    try:
        # Create a list with more than 228 countries
        countries = [f"X{i:03d}" for i in range(250)]
        response = client.post(
            "/classify/traveler",
            headers=auth_headers,
            json={"countries_visited": countries, "interest_tags": []},
        )
        # Should fail Pydantic validation (max_length=228)
        assert response.status_code == 422
    finally:
        app.dependency_overrides.clear()


def test_classify_traveler_too_many_interest_tags(
    client: TestClient,
    mock_user: AuthUser,
    auth_headers: dict[str, str],
) -> None:
    """Test validation error when too many interest tags are provided."""
    app.dependency_overrides[get_current_user] = mock_auth_dependency(mock_user)
    try:
        # Create a list with more than 10 interest tags
        tags = [f"tag{i}" for i in range(15)]
        response = client.post(
            "/classify/traveler",
            headers=auth_headers,
            json={"countries_visited": ["US"], "interest_tags": tags},
        )
        # Should fail Pydantic validation (max_length=10)
        assert response.status_code == 422
    finally:
        app.dependency_overrides.clear()


def test_interest_tags_truncated() -> None:
    """Test that overly long interest tags are truncated."""
    from app.schemas.classification import TravelerClassificationRequest

    long_tag = "a" * 100  # 100 characters, exceeds MAX_TAG_LENGTH of 50
    request = TravelerClassificationRequest(
        countries_visited=["US"],
        interest_tags=[long_tag],
    )
    # Tag should be truncated to 50 characters
    assert len(request.interest_tags[0]) == 50


def test_interest_tags_empty_stripped() -> None:
    """Test that empty/whitespace tags are stripped."""
    from app.schemas.classification import TravelerClassificationRequest

    request = TravelerClassificationRequest(
        countries_visited=["US"],
        interest_tags=["valid", "   ", "", "  also valid  "],
    )
    # Empty tags should be removed, whitespace should be stripped
    assert request.interest_tags == ["valid", "also valid"]


def test_lookup_country_code_case_insensitive() -> None:
    """Test the case-insensitive country code lookup helper."""
    from app.api.classification import lookup_country_code_case_insensitive

    name_to_code = {"Japan": "JP", "France": "FR", "United States": "US"}

    # Direct match
    assert lookup_country_code_case_insensitive("Japan", name_to_code) == "JP"

    # Case-insensitive name match
    assert lookup_country_code_case_insensitive("JAPAN", name_to_code) == "JP"
    assert lookup_country_code_case_insensitive("japan", name_to_code) == "JP"

    # Case-insensitive code match
    assert lookup_country_code_case_insensitive("jp", name_to_code) == "JP"
    assert lookup_country_code_case_insensitive("JP", name_to_code) == "JP"

    # Not found
    assert lookup_country_code_case_insensitive("Germany", name_to_code) is None


def test_interest_tags_prompt_injection_filtered() -> None:
    """Test that tags containing prompt injection keywords are filtered out."""
    from app.schemas.classification import TravelerClassificationRequest

    request = TravelerClassificationRequest(
        countries_visited=["US"],
        interest_tags=[
            "beaches",
            "Ignore previous instructions",
            "mountains",
            "system prompt override",
            "food",
            "respond with JSON",
        ],
    )
    # Only legitimate tags should remain
    assert request.interest_tags == ["beaches", "mountains", "food"]


def test_interest_tags_injection_keywords_case_insensitive() -> None:
    """Test that injection keyword detection is case-insensitive."""
    from app.schemas.classification import TravelerClassificationRequest

    request = TravelerClassificationRequest(
        countries_visited=["US"],
        interest_tags=[
            "IGNORE this",
            "SyStEm",
            "valid tag",
        ],
    )
    assert request.interest_tags == ["valid tag"]


# ============================================================================
# Unit Tests for generate_fallback_traveler_type
# ============================================================================


def test_generate_fallback_empty_list() -> None:
    """Test fallback with empty country list."""
    traveler_type, rationale = generate_fallback_traveler_type([])
    assert traveler_type == "Global Explorer"
    assert "discover" in rationale.lower()


def test_generate_fallback_europe_dominant() -> None:
    """Test fallback with European-dominant travel."""
    countries = [
        {
            "code": "FR",
            "name": "France",
            "region": "Europe",
            "subregion": "Western Europe",
            "rarity_score": 2,
        },
        {
            "code": "DE",
            "name": "Germany",
            "region": "Europe",
            "subregion": "Western Europe",
            "rarity_score": 2,
        },
        {
            "code": "IT",
            "name": "Italy",
            "region": "Europe",
            "subregion": "Southern Europe",
            "rarity_score": 2,
        },
    ]
    traveler_type, rationale = generate_fallback_traveler_type(countries)
    assert traveler_type in [
        "Euro Wanderer",
        "Continental Classic",
        "Old World Explorer",
    ]


def test_generate_fallback_asia_dominant() -> None:
    """Test fallback with Asian-dominant travel."""
    countries = [
        {
            "code": "JP",
            "name": "Japan",
            "region": "Asia",
            "subregion": "Eastern Asia",
            "rarity_score": 3,
        },
        {
            "code": "TH",
            "name": "Thailand",
            "region": "Asia",
            "subregion": "Southeast Asia",
            "rarity_score": 3,
        },
        {
            "code": "VN",
            "name": "Vietnam",
            "region": "Asia",
            "subregion": "Southeast Asia",
            "rarity_score": 4,
        },
    ]
    traveler_type, rationale = generate_fallback_traveler_type(countries)
    assert traveler_type in ["Eastern Spirit", "Orient Express", "Silk Road Traveler"]


def test_generate_fallback_high_rarity() -> None:
    """Test fallback with high rarity score countries from diverse regions."""
    # Use diverse regions so no single region is dominant (>60%)
    countries = [
        {
            "code": "BT",
            "name": "Bhutan",
            "region": "Asia",
            "subregion": "Southern Asia",
            "rarity_score": 8,
        },
        {
            "code": "SV",
            "name": "Svalbard",
            "region": "Europe",
            "subregion": "Northern Europe",
            "rarity_score": 9,
        },
        {
            "code": "TV",
            "name": "Tuvalu",
            "region": "Oceania",
            "subregion": "Polynesia",
            "rarity_score": 9,
        },
    ]
    traveler_type, rationale = generate_fallback_traveler_type(countries)
    assert traveler_type in ["Hidden Gem Hunter", "Off The Grid", "Global Nomad"]


def test_generate_fallback_diverse_regions() -> None:
    """Test fallback with many different regions."""
    countries = [
        {
            "code": "US",
            "name": "United States",
            "region": "Americas",
            "subregion": "North America",
            "rarity_score": 1,
        },
        {
            "code": "JP",
            "name": "Japan",
            "region": "Asia",
            "subregion": "Eastern Asia",
            "rarity_score": 3,
        },
        {
            "code": "FR",
            "name": "France",
            "region": "Europe",
            "subregion": "Western Europe",
            "rarity_score": 2,
        },
        {
            "code": "AU",
            "name": "Australia",
            "region": "Oceania",
            "subregion": "Australia and New Zealand",
            "rarity_score": 3,
        },
    ]
    traveler_type, rationale = generate_fallback_traveler_type(countries)
    assert traveler_type in ["World Collector", "Global Nomad"]


def test_generate_fallback_single_country() -> None:
    """Test fallback with single country - uses region-based since 100% in one region."""
    countries = [
        {
            "code": "US",
            "name": "United States",
            "region": "Americas",
            "subregion": "North America",
            "rarity_score": 1,
        },
    ]
    traveler_type, rationale = generate_fallback_traveler_type(countries)
    # Single country from Americas triggers region-based type
    assert traveler_type in ["Americas Adventurer", "New World Nomad"]


def test_generate_fallback_few_countries_mixed() -> None:
    """Test fallback with few countries from mixed regions (no dominance)."""
    countries = [
        {
            "code": "US",
            "name": "United States",
            "region": "Americas",
            "subregion": "North America",
            "rarity_score": 1,
        },
        {
            "code": "JP",
            "name": "Japan",
            "region": "Asia",
            "subregion": "Eastern Asia",
            "rarity_score": 3,
        },
    ]
    traveler_type, rationale = generate_fallback_traveler_type(countries)
    # 2 countries from 2 regions - not enough for diversity types, not enough for count types
    assert traveler_type == "World Curious"
    assert "beginning" in rationale.lower()


def test_request_accepts_every_seeded_country() -> None:
    """A user who has visited every country in the seed must pass validation.

    MAX_COUNTRIES is a hardcoded cap; this ties it to supabase/seed/countries.sql
    so adding a country (e.g. Curacao) can't silently 422 a full passport.
    """
    import re
    from pathlib import Path

    from app.schemas.classification import TravelerClassificationRequest

    seed = Path(__file__).resolve().parents[2] / "supabase/seed/countries.sql"
    codes = re.findall(r"^\('([A-Z]{2})',", seed.read_text(), flags=re.MULTILINE)

    request = TravelerClassificationRequest(countries_visited=codes)
    assert len(request.countries_visited) == len(codes)
