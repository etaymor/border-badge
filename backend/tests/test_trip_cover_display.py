"""Display cover fields on trip responses.

GET /trips substitutes the first entry photo as the cover when a trip has none.
GET /trips/{id} must expose the same *display* cover (so the mobile detail
screen can seed itself from the list cache without the hero jumping), while
keeping `cover_image_url` raw there, because the trip edit form reads it.

Both responses also carry a card-sized `cover_thumbnail_url`: user-uploaded
covers are stored at up to 2048px and were being decoded into 200pt cards.
"""

from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
from fastapi.testclient import TestClient

from app.core.media import TRIP_CARD_COVER_WIDTH
from app.core.security import AuthUser, get_current_user
from app.main import app
from tests.conftest import mock_auth_dependency, supabase_tables

BASE = "https://test.supabase.co"
STORED_COVER = f"{BASE}/storage/v1/object/public/media/user-1/cover.jpg"
STORED_COVER_CARD = (
    f"{BASE}/storage/v1/render/image/public/media/user-1/cover.jpg"
    f"?width={TRIP_CARD_COVER_WIDTH}&quality=80"
)
FALLBACK_PATH = "user-1/entry-photo_thumb.jpg"
FALLBACK_URL = f"{BASE}/storage/v1/object/public/media/{FALLBACK_PATH}"
FALLBACK_CARD = (
    f"{BASE}/storage/v1/render/image/public/media/{FALLBACK_PATH}"
    f"?width={TRIP_CARD_COVER_WIDTH}&quality=80"
)
GOOGLE_COVER = "https://lh3.googleusercontent.com/places/abc=w1600"


@pytest.fixture
def as_user(mock_user: AuthUser):
    app.dependency_overrides[get_current_user] = mock_auth_dependency(mock_user)
    yield
    app.dependency_overrides.clear()


def _trip_row(sample_trip: dict[str, Any], cover: str | None) -> dict[str, Any]:
    return {**sample_trip, "cover_image_url": cover, "country": {"code": "US"}}


def _list(client: TestClient, db: AsyncMock, headers: dict[str, str]) -> Any:
    with patch("app.api.trips.get_supabase_client", return_value=db):
        response = client.get("/trips", headers=headers)
    assert response.status_code == 200
    return response.json()


def _detail(
    client: TestClient, db: AsyncMock, headers: dict[str, str], trip_id: str
) -> Any:
    with patch("app.api.trips.get_supabase_client", return_value=db):
        response = client.get(f"/trips/{trip_id}", headers=headers)
    assert response.status_code == 200
    return response.json()


@pytest.mark.usefixtures("as_user")
class TestListTripCovers:
    def test_uploaded_cover_gets_card_sized_thumbnail(
        self,
        client: TestClient,
        mock_supabase_client: AsyncMock,
        auth_headers: dict[str, str],
        sample_trip: dict[str, Any],
    ) -> None:
        mock_supabase_client.get.side_effect = supabase_tables(
            trip=[_trip_row(sample_trip, STORED_COVER)]
        )
        [trip] = _list(client, mock_supabase_client, auth_headers)

        assert trip["cover_image_url"] == STORED_COVER
        assert trip["display_cover_url"] == STORED_COVER
        assert trip["cover_thumbnail_url"] == STORED_COVER_CARD
        mock_supabase_client.rpc.assert_not_called()

    def test_fallback_cover_is_exposed_and_resized(
        self,
        client: TestClient,
        mock_supabase_client: AsyncMock,
        auth_headers: dict[str, str],
        sample_trip: dict[str, Any],
    ) -> None:
        mock_supabase_client.get.side_effect = supabase_tables(
            trip=[_trip_row(sample_trip, None)]
        )
        mock_supabase_client.rpc.return_value = [
            {"trip_id": sample_trip["id"], "file_path": FALLBACK_PATH}
        ]
        [trip] = _list(client, mock_supabase_client, auth_headers)

        # Kept substituted for app builds that predate display_cover_url.
        assert trip["cover_image_url"] == FALLBACK_URL
        assert trip["display_cover_url"] == FALLBACK_URL
        assert trip["cover_thumbnail_url"] == FALLBACK_CARD

    def test_foreign_cover_passes_through(
        self,
        client: TestClient,
        mock_supabase_client: AsyncMock,
        auth_headers: dict[str, str],
        sample_trip: dict[str, Any],
    ) -> None:
        mock_supabase_client.get.side_effect = supabase_tables(
            trip=[_trip_row(sample_trip, GOOGLE_COVER)]
        )
        [trip] = _list(client, mock_supabase_client, auth_headers)

        assert trip["display_cover_url"] == GOOGLE_COVER
        assert trip["cover_thumbnail_url"] == GOOGLE_COVER

    def test_no_cover_and_no_photos(
        self,
        client: TestClient,
        mock_supabase_client: AsyncMock,
        auth_headers: dict[str, str],
        sample_trip: dict[str, Any],
    ) -> None:
        mock_supabase_client.get.side_effect = supabase_tables(
            trip=[_trip_row(sample_trip, None)]
        )
        [trip] = _list(client, mock_supabase_client, auth_headers)

        assert trip["cover_image_url"] is None
        assert trip["display_cover_url"] is None
        assert trip["cover_thumbnail_url"] is None


@pytest.mark.usefixtures("as_user")
class TestGetTripCovers:
    def test_fallback_is_display_only_raw_cover_stays_null(
        self,
        client: TestClient,
        mock_supabase_client: AsyncMock,
        auth_headers: dict[str, str],
        sample_trip: dict[str, Any],
    ) -> None:
        mock_supabase_client.get.side_effect = supabase_tables(
            trip=[{**_trip_row(sample_trip, None), "trip_tags": []}]
        )
        mock_supabase_client.rpc.return_value = [
            {"trip_id": sample_trip["id"], "file_path": FALLBACK_PATH}
        ]
        trip = _detail(client, mock_supabase_client, auth_headers, sample_trip["id"])

        # The edit form reads cover_image_url: it must not see the entry photo.
        assert trip["cover_image_url"] is None
        assert trip["display_cover_url"] == FALLBACK_URL
        assert trip["cover_thumbnail_url"] == FALLBACK_CARD
        mock_supabase_client.rpc.assert_awaited_once_with(
            "get_first_media_per_trip", {"trip_ids": [sample_trip["id"]]}
        )

    def test_explicit_cover_skips_fallback_lookup(
        self,
        client: TestClient,
        mock_supabase_client: AsyncMock,
        auth_headers: dict[str, str],
        sample_trip: dict[str, Any],
    ) -> None:
        mock_supabase_client.get.side_effect = supabase_tables(
            trip=[{**_trip_row(sample_trip, STORED_COVER), "trip_tags": []}]
        )
        trip = _detail(client, mock_supabase_client, auth_headers, sample_trip["id"])

        assert trip["cover_image_url"] == STORED_COVER
        assert trip["display_cover_url"] == STORED_COVER
        assert trip["cover_thumbnail_url"] == STORED_COVER_CARD
        mock_supabase_client.rpc.assert_not_called()

    @pytest.mark.parametrize("cover", [None, STORED_COVER, GOOGLE_COVER])
    def test_display_fields_match_the_list(
        self,
        cover: str | None,
        client: TestClient,
        mock_supabase_client: AsyncMock,
        auth_headers: dict[str, str],
        sample_trip: dict[str, Any],
    ) -> None:
        """The mobile detail screen seeds from the list; the two must agree."""
        mock_supabase_client.get.side_effect = supabase_tables(
            trip=[{**_trip_row(sample_trip, cover), "trip_tags": []}]
        )
        mock_supabase_client.rpc.return_value = [
            {"trip_id": sample_trip["id"], "file_path": FALLBACK_PATH}
        ]
        [listed] = _list(client, mock_supabase_client, auth_headers)
        detail = _detail(client, mock_supabase_client, auth_headers, sample_trip["id"])

        for field in ("display_cover_url", "cover_thumbnail_url"):
            assert detail[field] == listed[field], field


@pytest.mark.usefixtures("as_user")
def test_detail_survives_a_failed_fallback_lookup(
    client: TestClient,
    mock_supabase_client: AsyncMock,
    auth_headers: dict[str, str],
    sample_trip: dict[str, Any],
) -> None:
    """The fallback cover is cosmetic; it must not 500 the trip detail."""
    mock_supabase_client.get.side_effect = supabase_tables(
        trip=[{**_trip_row(sample_trip, None), "trip_tags": []}]
    )
    mock_supabase_client.rpc.side_effect = RuntimeError("rpc down")
    trip = _detail(client, mock_supabase_client, auth_headers, sample_trip["id"])

    assert trip["display_cover_url"] is None
    assert trip["cover_thumbnail_url"] is None
