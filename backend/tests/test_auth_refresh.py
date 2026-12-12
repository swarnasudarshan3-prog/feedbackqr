"""Refresh rotation: atomic claim, grace window for second tabs, reuse (theft) detection."""

from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.jwt import hash_token
from app.models import RefreshToken, User
from app.services import auth_service
from tests.conftest import API, PASSWORD, post_logout, post_refresh, refresh_cookie_of

LOGIN = f"{API}/auth/login"
REFRESH_URL = f"{API}/auth/refresh"


def login(client: TestClient) -> dict[str, str]:
    """Log in; returns the access token and the refresh token taken from the Set-Cookie."""
    r = client.post(LOGIN, data={"username": "owner@example.com", "password": PASSWORD})
    assert r.status_code == 200
    refresh = refresh_cookie_of(r)
    assert refresh
    return {"access_token": r.json()["access_token"], "refresh_token": refresh}


def rotate(client: TestClient, token: str):  # type: ignore[no-untyped-def]
    return post_refresh(client, token)


def new_token(response) -> dict[str, str]:  # type: ignore[no-untyped-def]
    """The rotated pair of a successful /auth/refresh response."""
    refresh = refresh_cookie_of(response)
    assert refresh
    return {"access_token": response.json()["access_token"], "refresh_token": refresh}


def row_for(db: Session, token: str) -> RefreshToken:
    db.expire_all()
    row = db.scalar(select(RefreshToken).where(RefreshToken.token_hash == hash_token(token)))
    assert row is not None
    return row


def test_grace_window_second_tab_is_rejected_without_family_revocation(
    client: TestClient, user: User, db: Session
) -> None:
    first = login(client)
    second = new_token(rotate(client, first["refresh_token"]))
    # a second tab presents the same (just-rotated) token within the grace window
    late = rotate(client, first["refresh_token"])
    assert late.status_code == 401
    assert late.json() == {
        "error": {"code": "refresh_token_rotated", "message": "Token was already refreshed"}
    }
    # family NOT revoked: the new child still works
    assert not row_for(db, second["refresh_token"]).revoked
    third = rotate(client, second["refresh_token"])
    assert third.status_code == 200


def test_grace_window_401_keeps_the_cookie(client: TestClient, user: User) -> None:
    first = login(client)
    rotate(client, first["refresh_token"])
    late = rotate(client, first["refresh_token"])
    assert late.status_code == 401
    assert late.json()["error"]["code"] == "refresh_token_rotated"
    assert "set-cookie" not in late.headers  # the sibling tab's fresh cookie must survive


def test_theft_401_clears_cookie_and_revokes_family(
    client: TestClient, user: User, db: Session
) -> None:
    first = login(client)
    second = new_token(rotate(client, first["refresh_token"]))
    old = row_for(db, first["refresh_token"])
    old.rotated_at = datetime.now(UTC) - timedelta(minutes=5)
    db.commit()
    replay = rotate(client, first["refresh_token"])
    assert replay.status_code == 401
    assert replay.json()["error"]["code"] == "invalid_token"
    cookie = replay.headers["set-cookie"].lower()
    assert "refresh_token=" in cookie and "max-age=0" in cookie
    assert "path=/api/v1/auth" in cookie and "httponly" in cookie and "samesite=strict" in cookie
    assert refresh_cookie_of(replay) in (None, "")
    assert row_for(db, second["refresh_token"]).revoked


def test_reuse_after_grace_window_revokes_family(
    client: TestClient, user: User, db: Session
) -> None:
    first = login(client)
    second = new_token(rotate(client, first["refresh_token"]))
    old = row_for(db, first["refresh_token"])
    old.rotated_at = datetime.now(UTC) - timedelta(
        seconds=auth_service.REFRESH_REUSE_GRACE_SECONDS + 5
    )
    db.commit()

    replay = rotate(client, first["refresh_token"])
    assert replay.status_code == 401
    assert replay.json()["error"]["code"] == "invalid_token"
    assert set(replay.json()["error"]) == {"code", "message"}
    assert row_for(db, second["refresh_token"]).revoked  # whole family killed
    assert rotate(client, second["refresh_token"]).status_code == 401


def test_grace_window_boundary_uses_constant(client: TestClient, user: User, db: Session) -> None:
    assert auth_service.REFRESH_REUSE_GRACE_SECONDS == 10
    first = login(client)
    rotate(client, first["refresh_token"])
    old = row_for(db, first["refresh_token"])
    old.rotated_at = datetime.now(UTC) - timedelta(seconds=9)
    db.commit()
    assert rotate(client, first["refresh_token"]).json()["error"]["code"] == "refresh_token_rotated"


def test_logged_out_token_reuse_is_treated_as_theft(
    client: TestClient, user: User, db: Session
) -> None:
    tokens = login(client)
    other = login(client)
    post_logout(client, tokens["refresh_token"])
    replay = rotate(client, tokens["refresh_token"])  # revoked but never rotated: no grace
    assert replay.status_code == 401
    assert replay.json()["error"]["code"] == "invalid_token"
    assert rotate(client, other["refresh_token"]).status_code == 401


def test_conditional_update_claims_exactly_once(
    client: TestClient, user: User, db: Session
) -> None:
    tokens = login(client)
    row = row_for(db, tokens["refresh_token"])
    assert auth_service._claim_rotation(db, row.id) is True
    assert auth_service._claim_rotation(db, row.id) is False
    db.commit()
    assert row_for(db, tokens["refresh_token"]).rotated_at is not None


def test_lost_race_mints_no_second_child(
    client: TestClient, user: User, db: Session, monkeypatch
) -> None:  # type: ignore[no-untyped-def]
    """Simulate the loser: validation passes, but another request wins the UPDATE first."""
    tokens = login(client)
    before = len(db.scalars(select(RefreshToken)).all())

    real_find = auth_service._find_refresh_row

    def racing_find(session: Session, token: str) -> RefreshToken | None:
        found = real_find(session, token)
        # the winner commits its rotation after the loser has read an unrevoked row
        assert found is not None and not found.revoked
        auth_service._claim_rotation(session, found.id)
        session.commit()
        session.expire_all()
        found = real_find(session, token)
        assert found is not None
        found.revoked = False  # loser still holds the stale, unrevoked view
        return found

    monkeypatch.setattr(auth_service, "_find_refresh_row", racing_find)
    r = rotate(client, tokens["refresh_token"])
    monkeypatch.undo()

    assert r.status_code == 401
    assert r.json()["error"]["code"] == "refresh_token_rotated"
    assert len(db.scalars(select(RefreshToken)).all()) == before  # no child minted
    assert not any(
        x.revoked for x in db.scalars(select(RefreshToken)).all() if x.rotated_at is None
    )
