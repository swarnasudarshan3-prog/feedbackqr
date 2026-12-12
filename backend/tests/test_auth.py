"""Auth: register, login, refresh rotation, logout, /me, token expiry, rate limits."""

from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.jwt import (
    ACCESS,
    REFRESH,
    create_access_token,
    create_refresh_token,
    hash_token,
)
from app.config import settings
from app.models import RefreshToken, User
from tests.conftest import (
    API,
    CSRF_HEADERS,
    PASSWORD,
    auth_for,
    make_user,
    post_logout,
    post_refresh,
    refresh_cookie_of,
)

REGISTER = f"{API}/auth/register"
LOGIN = f"{API}/auth/login"
REFRESH_URL = f"{API}/auth/refresh"
LOGOUT = f"{API}/auth/logout"
ME = f"{API}/auth/me"


def _claims(sub: str = "1") -> dict[str, object]:
    """A complete, valid access-token claim set (iss/aud/iat/exp/sub/type)."""
    now = datetime.now(UTC)
    return {
        "sub": sub,
        "type": ACCESS,
        "iat": now,
        "exp": now + timedelta(minutes=5),
        "iss": "feedbackqr",
        "aud": "feedbackqr-api",
    }


def login(client: TestClient, email: str = "owner@example.com", password: str = PASSWORD):  # type: ignore[no-untyped-def]
    return client.post(LOGIN, data={"username": email, "password": password})


# ------------------------------------------------------------------------------ register
def test_register_success(client: TestClient, db: Session) -> None:
    r = client.post(
        REGISTER,
        json={
            "email": "new@example.com",
            "password": "longenough-passphrase",
            "full_name": "  New Person ",
        },
    )
    assert r.status_code == 201
    body = r.json()
    assert body["email"] == "new@example.com"
    assert body["full_name"] == "New Person"
    assert body["role"] == "user"
    assert body["is_active"] is True and body["is_verified"] is False
    assert "hashed_password" not in body and "password" not in body
    stored = db.scalar(select(User).where(User.email == "new@example.com"))
    assert stored is not None
    assert stored.hashed_password and stored.hashed_password != "longenough-passphrase"


def test_register_blank_full_name_becomes_null(client: TestClient) -> None:
    r = client.post(
        REGISTER,
        json={"email": "a@example.com", "password": "longenough-passphrase", "full_name": "   "},
    )
    assert r.status_code == 201
    assert r.json()["full_name"] is None


def test_register_duplicate_email_409(client: TestClient, user: User) -> None:
    r = client.post(REGISTER, json={"email": user.email, "password": "longenough-passphrase"})
    assert r.status_code == 409
    assert r.json()["error"]["code"] == "email_exists"


def test_register_email_is_case_insensitive(client: TestClient, user: User) -> None:
    r = client.post(
        REGISTER, json={"email": "OWNER@Example.COM", "password": "longenough-passphrase"}
    )
    assert r.status_code == 409


def test_register_stores_lowercase_email(client: TestClient) -> None:
    r = client.post(
        REGISTER, json={"email": "MiXed@Example.com", "password": "longenough-passphrase"}
    )
    assert r.status_code == 201
    assert r.json()["email"] == "mixed@example.com"


@pytest.mark.parametrize(
    "payload",
    [
        {"email": "a@example.com", "password": "short"},
        {"email": "a@example.com", "password": "x" * 14},
        {"email": "a@example.com", "password": "x" * 129},
        {"email": "not-an-email", "password": "longenough-passphrase"},
        {"email": "a@example.com"},
        {"password": "longenough-passphrase"},
        {"email": "a@example.com", "password": "longenough-passphrase", "full_name": "x" * 101},
    ],
)
def test_register_validation_errors(client: TestClient, payload: dict[str, str]) -> None:
    r = client.post(REGISTER, json=payload)
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "validation_error"


def _register(client: TestClient, password: str, email: str = "b@example.com"):  # type: ignore[no-untyped-def]
    return client.post(REGISTER, json={"email": email, "password": password})


def test_register_password_14_chars_rejected_with_readable_message(client: TestClient) -> None:
    r = _register(client, "a" * 14)
    assert r.status_code == 422
    err = r.json()["error"]
    assert err["code"] == "validation_error"
    assert "password" in err["message"] and "at least 15 characters" in err["message"]


@pytest.mark.parametrize("length", [15, 128])
def test_register_password_length_boundaries_accepted(client: TestClient, length: int) -> None:
    assert _register(client, "a" * length).status_code == 201


def test_register_password_129_chars_rejected(client: TestClient) -> None:
    r = _register(client, "a" * 129)
    assert r.status_code == 422
    assert "at most 128 characters" in r.json()["error"]["message"]


def test_register_lowercase_only_passphrase_accepted_no_composition_rules(
    client: TestClient,
) -> None:
    assert _register(client, "correct horse battery").status_code == 201


@pytest.mark.parametrize("password", ["é" * 100, "pässwörd-日本語-🔑" * 6, "日" * 128])
def test_register_and_login_multibyte_passwords_beyond_72_bytes(
    client: TestClient, password: str
) -> None:
    """The old bcrypt 72-byte limit is gone: long multibyte passwords work end to end."""
    assert len(password.encode("utf-8")) > 72 and len(password) <= 128
    assert _register(client, password).status_code == 201
    assert login(client, "b@example.com", password).status_code == 200
    assert login(client, "b@example.com", password[:-1] + "x").status_code == 401


def test_login_does_not_enforce_the_registration_minimum(client: TestClient, db: Session) -> None:
    make_user(db, "legacy@example.com", password="short-pw")  # 8 chars, pre-existing account
    assert login(client, "legacy@example.com", "short-pw").status_code == 200
    assert login(client, "legacy@example.com", "x").status_code == 401  # wrong, not a 422


# ---------------------------------------------------------------------------------- login
def test_login_success_returns_tokens(client: TestClient, user: User, db: Session) -> None:
    r = login(client)
    assert r.status_code == 200
    body = r.json()
    assert body["token_type"] == "bearer"
    assert body["access_token"]
    assert set(body) == {"access_token", "token_type"}  # refresh token is cookie-only
    refresh = refresh_cookie_of(r)
    assert refresh
    row = db.scalar(select(RefreshToken).where(RefreshToken.user_id == user.id))
    assert row is not None
    # only the hash is stored, never the raw token
    assert row.token_hash == hash_token(refresh)
    assert row.token_hash != refresh


def test_login_sets_httponly_strict_cookie_with_attributes(client: TestClient, user: User) -> None:
    r = login(client)
    cookie = r.headers["set-cookie"]
    lowered = cookie.lower()
    assert cookie.startswith("refresh_token=")
    assert "httponly" in lowered
    assert "samesite=strict" in lowered
    assert "path=/api/v1/auth" in lowered
    assert f"max-age={settings.REFRESH_TOKEN_EXPIRE_DAYS * 86400}" in lowered
    assert "secure" not in lowered.replace("samesite", "")  # ENVIRONMENT=test: plain-http dev


def test_login_cookie_is_secure_when_setting_says_so(
    client: TestClient, user: User, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "REFRESH_COOKIE_SECURE", "true")
    assert "; secure" in login(client).headers["set-cookie"].lower()


def test_failed_login_sets_no_cookie(client: TestClient, user: User) -> None:
    assert "set-cookie" not in login(client, password="wrong-password").headers


def test_login_email_case_insensitive(client: TestClient, user: User) -> None:
    assert login(client, "OWNER@EXAMPLE.COM").status_code == 200


def test_login_wrong_password(client: TestClient, user: User) -> None:
    r = login(client, password="wrong-password")
    assert r.status_code == 401
    assert r.json()["error"]["code"] == "invalid_credentials"
    assert r.headers["www-authenticate"] == "Bearer"


def test_login_unknown_user(client: TestClient) -> None:
    r = login(client, "nobody@example.com")
    assert r.status_code == 401
    assert r.json()["error"]["code"] == "invalid_credentials"


def test_login_google_only_account(client: TestClient, db: Session) -> None:
    make_user(db, "g@example.com", password=None, google_id="g-1")
    r = login(client, "g@example.com", "anything-at-all")
    assert r.status_code == 401
    assert r.json()["error"]["code"] == "invalid_credentials"


def test_login_inactive_user(client: TestClient, db: Session) -> None:
    make_user(db, "off@example.com", is_active=False)
    r = login(client, "off@example.com")
    assert r.status_code == 401
    assert r.json()["error"]["code"] == "invalid_credentials"


def test_login_missing_fields_422(client: TestClient) -> None:
    assert client.post(LOGIN, data={"username": "a@example.com"}).status_code == 422


# ------------------------------------------------------------------------------------ /me
def test_me_authorized(client: TestClient, user: User, headers: dict[str, str]) -> None:
    r = client.get(ME, headers=headers)
    assert r.status_code == 200
    body = r.json()
    assert body["id"] == user.id and body["email"] == user.email
    assert set(body) == {
        "id",
        "email",
        "full_name",
        "is_active",
        "is_verified",
        "role",
        "avatar_url",
        "created_at",
    }


def test_me_without_token(client: TestClient) -> None:
    r = client.get(ME)
    assert r.status_code == 401
    assert r.json()["error"]["code"] == "unauthorized"


def test_me_garbage_token(client: TestClient) -> None:
    r = client.get(ME, headers={"Authorization": "Bearer not.a.jwt"})
    assert r.status_code == 401


def test_me_rejects_refresh_token_as_access(client: TestClient, user: User) -> None:
    token, _ = create_refresh_token(user.id)
    r = client.get(ME, headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 401


def test_me_expired_access_token(
    client: TestClient, user: User, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "ACCESS_TOKEN_EXPIRE_MINUTES", -1)
    token = create_access_token(user.id)
    monkeypatch.undo()
    r = client.get(ME, headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 401


def test_me_token_signed_with_other_key(client: TestClient, user: User) -> None:
    import jwt

    bad = jwt.encode(
        _claims(sub=str(user.id)),
        "some-other-secret-that-is-long-enough",
        algorithm="HS256",
    )
    assert client.get(ME, headers={"Authorization": f"Bearer {bad}"}).status_code == 401


@pytest.mark.parametrize("sub", ["abc", None])
def test_me_bad_subject(client: TestClient, sub: str | None) -> None:
    import jwt

    claims = _claims()
    del claims["sub"]
    if sub is not None:
        claims["sub"] = sub
    token = jwt.encode(claims, settings.SECRET_KEY, algorithm="HS256")
    assert client.get(ME, headers={"Authorization": f"Bearer {token}"}).status_code == 401


def test_me_deleted_user(client: TestClient, db: Session, user: User) -> None:
    headers = auth_for(user)
    db.delete(user)
    db.commit()
    assert client.get(ME, headers=headers).status_code == 401


def test_me_inactive_user(client: TestClient, db: Session, user: User) -> None:
    headers = auth_for(user)
    user.is_active = False
    db.commit()
    assert client.get(ME, headers=headers).status_code == 401


# ----------------------------------------------------------------------------- refresh
def _login_token(client: TestClient) -> str:
    token = refresh_cookie_of(login(client))
    assert token
    return token


def test_refresh_rotates_token_and_cookie(client: TestClient, user: User, db: Session) -> None:
    first = _login_token(client)
    r = post_refresh(client, first)
    assert r.status_code == 200
    body = r.json()
    assert set(body) == {"access_token", "token_type"}  # no refresh_token in the JSON body
    second = refresh_cookie_of(r)
    assert second and second != first
    lowered = r.headers["set-cookie"].lower()
    assert "httponly" in lowered and "samesite=strict" in lowered and "path=/api/v1/auth" in lowered
    assert (
        client.get(ME, headers={"Authorization": f"Bearer {body['access_token']}"}).status_code
        == 200
    )
    rows = db.scalars(select(RefreshToken).order_by(RefreshToken.id)).all()
    assert [r.revoked for r in rows] == [True, False]
    assert rows[0].rotated_at is not None and rows[1].rotated_at is None


def test_refresh_reuse_detection_revokes_whole_family(
    client: TestClient, user: User, db: Session
) -> None:
    first = _login_token(client)
    second = refresh_cookie_of(post_refresh(client, first))
    old = db.scalars(select(RefreshToken).order_by(RefreshToken.id)).first()
    assert old is not None
    old.rotated_at = datetime.now(UTC) - timedelta(minutes=5)  # outside the grace window
    db.commit()
    # replaying the already-rotated token is treated as theft
    assert post_refresh(client, first).status_code == 401
    # ... and the legitimate newest token is now dead too
    assert post_refresh(client, second).status_code == 401


def test_refresh_without_cookie_is_401_invalid_token(client: TestClient) -> None:
    r = post_refresh(client, None)
    assert r.status_code == 401
    assert r.json()["error"]["code"] == "invalid_token"
    assert r.headers["www-authenticate"] == "Bearer"


def test_refresh_with_empty_cookie_is_401_invalid_token(client: TestClient) -> None:
    r = post_refresh(client, "")
    assert r.status_code == 401
    assert r.json()["error"]["code"] == "invalid_token"


def test_refresh_ignores_a_request_body(client: TestClient, user: User) -> None:
    token = _login_token(client)
    client.cookies.clear()
    r = client.post(REFRESH_URL, json={"refresh_token": token}, headers=CSRF_HEADERS)
    assert r.status_code == 401  # a body token is never accepted, only the cookie


def test_refresh_rejects_access_token(client: TestClient, user: User) -> None:
    access = login(client).json()["access_token"]
    assert post_refresh(client, access).status_code == 401


def test_refresh_rejects_garbage_and_clears_cookie(client: TestClient) -> None:
    r = post_refresh(client, "garbage")
    assert r.status_code == 401
    lowered = r.headers["set-cookie"].lower()
    assert "refresh_token=" in lowered and "max-age=0" in lowered


def test_refresh_unknown_but_validly_signed_token(client: TestClient, user: User) -> None:
    token, _ = create_refresh_token(user.id)  # never persisted
    assert post_refresh(client, token).status_code == 401


def test_refresh_expired_jwt(
    client: TestClient, user: User, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "REFRESH_TOKEN_EXPIRE_DAYS", -1)
    token, _ = create_refresh_token(user.id)
    monkeypatch.undo()
    assert post_refresh(client, token).status_code == 401


def test_refresh_expired_db_row(client: TestClient, user: User, db: Session) -> None:
    token = _login_token(client)
    row = db.scalar(select(RefreshToken))
    assert row is not None
    row.expires_at = datetime.now(UTC) - timedelta(minutes=1)
    db.commit()
    assert post_refresh(client, token).status_code == 401


def test_refresh_for_inactive_user(client: TestClient, user: User, db: Session) -> None:
    token = _login_token(client)
    user.is_active = False
    db.commit()
    assert post_refresh(client, token).status_code == 401


def test_refresh_token_subject_must_match_row(client: TestClient, user: User, db: Session) -> None:
    other = make_user(db, "second@example.com")
    token = _login_token(client)
    row = db.scalar(select(RefreshToken))
    assert row is not None
    row.user_id = other.id  # row no longer belongs to the token's subject
    db.commit()
    assert post_refresh(client, token).status_code == 401


# ------------------------------------------------------------------------------ logout
def test_logout_revokes_token_and_clears_cookie(
    client: TestClient, user: User, db: Session
) -> None:
    token = _login_token(client)
    r = post_logout(client, token)
    assert r.status_code == 204 and r.content == b""
    lowered = r.headers["set-cookie"].lower()
    assert "refresh_token=" in lowered and "max-age=0" in lowered
    assert "path=/api/v1/auth" in lowered and "httponly" in lowered
    row = db.scalar(select(RefreshToken).where(RefreshToken.token_hash == hash_token(token)))
    assert row is not None and row.revoked
    assert post_refresh(client, token).status_code == 401


def test_logout_without_cookie_is_204_and_clears(client: TestClient) -> None:
    r = post_logout(client, None)
    assert r.status_code == 204
    assert "max-age=0" in r.headers["set-cookie"].lower()


def test_logout_is_idempotent_and_ignores_garbage_cookie(client: TestClient, user: User) -> None:
    token = _login_token(client)
    assert post_logout(client, token).status_code == 204
    assert post_logout(client, token).status_code == 204
    r = post_logout(client, "never-issued")
    assert r.status_code == 204
    assert "max-age=0" in r.headers["set-cookie"].lower()


# --------------------------------------------------------------------------------- csrf
@pytest.mark.parametrize("path", [REFRESH_URL, LOGOUT])
def test_csrf_missing_header_is_403(client: TestClient, user: User, path: str) -> None:
    token = _login_token(client)
    r = client.post(path, headers={"Cookie": f"refresh_token={token}"})
    assert r.status_code == 403
    assert r.json() == {"error": {"code": "csrf_failed", "message": "Request rejected"}}


@pytest.mark.parametrize("path", [REFRESH_URL, LOGOUT])
def test_csrf_wrong_header_value_is_403(client: TestClient, path: str) -> None:
    r = client.post(path, headers={"X-Requested-With": "XMLHttpRequest"})
    assert r.status_code == 403
    assert r.json()["error"]["code"] == "csrf_failed"


@pytest.mark.parametrize("path", [REFRESH_URL, LOGOUT])
@pytest.mark.parametrize(
    "origin", ["http://evil.test", "null", "http://localhost:3001", "https://localhost:3000"]
)
def test_csrf_foreign_origin_is_403_and_leaves_session_alone(
    client: TestClient, user: User, db: Session, path: str, origin: str
) -> None:
    token = _login_token(client)
    r = client.post(
        path, headers={**CSRF_HEADERS, "Origin": origin, "Cookie": f"refresh_token={token}"}
    )
    assert r.status_code == 403
    assert r.json()["error"]["code"] == "csrf_failed"
    assert "set-cookie" not in r.headers
    row = db.scalar(select(RefreshToken).where(RefreshToken.token_hash == hash_token(token)))
    assert row is not None and not row.revoked  # nothing was revoked or rotated


@pytest.mark.parametrize(
    "origin", ["http://localhost:3000", "http://localhost:3000/", "HTTP://LOCALHOST:3000"]
)
def test_csrf_allowed_origin_passes(client: TestClient, user: User, origin: str) -> None:
    token = _login_token(client)
    r = post_refresh(client, token, {"Origin": origin})
    assert r.status_code == 200


def test_csrf_frontend_url_origin_is_allowed(
    client: TestClient, user: User, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "FRONTEND_URL", "https://app.example.com/")
    token = _login_token(client)
    assert post_refresh(client, token, {"Origin": "https://app.example.com"}).status_code == 200
    assert post_logout(client, None, {"Origin": "https://app.example.com:443"}).status_code == 204


def test_csrf_no_origin_header_is_allowed_with_custom_header(
    client: TestClient, user: User
) -> None:
    token = _login_token(client)
    assert post_refresh(client, token).status_code == 200


# ------------------------------------------------------------------------- rate limits
def test_login_rate_limited_to_10_per_minute(client: TestClient, user: User) -> None:
    for _ in range(10):
        assert login(client, password="wrong-password").status_code == 401
    r = login(client, password="wrong-password")
    assert r.status_code == 429
    assert r.json()["error"]["code"] == "rate_limited"
    # even correct credentials are blocked while limited
    assert login(client).status_code == 429


def test_register_rate_limited(client: TestClient) -> None:
    for i in range(10):
        r = client.post(
            REGISTER, json={"email": f"u{i}@example.com", "password": "longenough-passphrase"}
        )
        assert r.status_code == 201
    r = client.post(
        REGISTER, json={"email": "u99@example.com", "password": "longenough-passphrase"}
    )
    assert r.status_code == 429


def test_rate_limiter_state_does_not_leak_between_tests(client: TestClient, user: User) -> None:
    # would fail if the previous test's 11 requests were still counted
    assert login(client).status_code == 200


# ------------------------------------------------------------------------- jwt helpers
def test_refresh_tokens_are_unique() -> None:
    a, _ = create_refresh_token(1)
    b, _ = create_refresh_token(1)
    assert a != b


def test_token_type_constants() -> None:
    assert (ACCESS, REFRESH) == ("access", "refresh")


# ------------------------------------------------------------------ NUL byte in passwords
def test_register_with_nul_byte_in_password_is_a_422(raw_client: TestClient) -> None:
    r = raw_client.post(
        f"{API}/auth/register",
        json={"email": "nul@example.com", "password": "abcdefghij\u0000klmnopq"},
    )
    assert r.status_code == 422


def test_login_with_nul_byte_for_unknown_user_is_a_401(raw_client: TestClient) -> None:
    r = raw_client.post(
        f"{API}/auth/login", data={"username": "ghost@example.com", "password": "pa\u0000ss"}
    )
    assert r.status_code == 401


def test_login_with_nul_byte_for_existing_user_is_a_401(raw_client: TestClient, user: User) -> None:
    r = raw_client.post(
        f"{API}/auth/login", data={"username": user.email, "password": "pa\u0000ss"}
    )
    assert r.status_code == 401


def test_verify_password_swallows_nul_byte_errors() -> None:
    from app.auth.jwt import hash_password, verify_password

    assert verify_password("a\u0000b", None) is False
    assert verify_password("a\u0000b", hash_password("whatever-long-password")) is False
