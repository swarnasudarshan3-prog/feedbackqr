"""Google OAuth endpoints with a mocked Google (httpx.MockTransport; no network)."""

from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import parse_qs, urlparse

import httpx
import jwt
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import oauth
from app.auth.jwt import OAUTH_STATE, create_access_token, create_oauth_state_token, decode_token
from app.config import settings
from app.models import User
from tests.conftest import API, make_user, post_refresh, refresh_cookie_of

URL = f"{API}/auth/google"
CALLBACK = f"{API}/auth/google/callback"

Handler = Callable[[httpx.Request], httpx.Response]


@pytest.fixture
def google_configured(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "GOOGLE_CLIENT_ID", "client-id")
    monkeypatch.setattr(settings, "GOOGLE_CLIENT_SECRET", "client-secret")


def install_google(monkeypatch: pytest.MonkeyPatch, handler: Handler) -> list[httpx.Request]:
    """Route every httpx.AsyncClient used by app.auth.oauth through `handler`."""
    seen: list[httpx.Request] = []
    real = httpx.AsyncClient

    def _handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return handler(request)

    def _factory(**kwargs: Any) -> httpx.AsyncClient:
        return real(transport=httpx.MockTransport(_handler), **kwargs)

    monkeypatch.setattr(httpx, "AsyncClient", _factory)
    return seen


def google_ok(userinfo: dict[str, Any] | None = None) -> Handler:
    info = {
        "sub": "google-123",
        "email": "Person@Example.com",
        "email_verified": True,
        "name": "Gina Google",
        "picture": "https://img.example/p.png",
    }
    info.update(userinfo or {})

    def _h(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/token"):
            return httpx.Response(200, json={"access_token": "g-access"})
        return httpx.Response(200, json=info)

    return _h


NONCE = "n" * 43
VERIFIER = "v" * 43
CHALLENGE = "c" * 43


def callback(  # type: ignore[no-untyped-def]
    client: TestClient,
    state: str | None = None,
    code: str = "auth-code",
    nonce: str = NONCE,
    verifier: str = VERIFIER,
):
    return client.get(
        CALLBACK,
        params={
            "code": code,
            "state": state or create_oauth_state_token(NONCE),
            "nonce": nonce,
            "code_verifier": verifier,
        },
    )


# --------------------------------------------------------------------- GET /auth/google
def start(client: TestClient, **over: str):  # type: ignore[no-untyped-def]
    params = {"nonce": NONCE, "code_challenge": CHALLENGE, **over}
    return client.get(URL, params=params)


def test_google_url_contains_signed_state(client: TestClient, google_configured: None) -> None:
    r = start(client)
    assert r.status_code == 200
    parsed = urlparse(r.json()["url"])
    assert f"{parsed.scheme}://{parsed.netloc}{parsed.path}" == oauth.GOOGLE_AUTH_URL
    q = parse_qs(parsed.query)
    assert q["client_id"] == ["client-id"]
    assert q["redirect_uri"] == ["http://localhost:3000/auth/callback"]
    assert q["response_type"] == ["code"]
    assert "email" in q["scope"][0]
    payload = decode_token(q["state"][0], OAUTH_STATE)
    assert payload["nonce"] == NONCE
    assert payload["jti"]
    assert q["code_challenge"] == [CHALLENGE]
    assert q["code_challenge_method"] == ["S256"]
    ttl = payload["exp"] - payload["iat"]
    assert ttl == 600  # 10 minutes


@pytest.mark.parametrize(
    "params",
    [
        {},
        {"nonce": NONCE},
        {"code_challenge": CHALLENGE},
        {"nonce": "short", "code_challenge": CHALLENGE},
        {"nonce": "n" * 129, "code_challenge": CHALLENGE},
        {"nonce": "n" * 40 + "!!!", "code_challenge": CHALLENGE},
        {"nonce": NONCE, "code_challenge": "c" * 42},
        {"nonce": NONCE, "code_challenge": "c" * 129},
        {"nonce": NONCE, "code_challenge": "c" * 42 + "="},
    ],
)
def test_google_url_requires_valid_params_422(
    client: TestClient, google_configured: None, params: dict[str, str]
) -> None:
    r = client.get(URL, params=params)
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "validation_error"


def test_google_url_not_configured_503(client: TestClient) -> None:
    r = start(client)
    assert r.status_code == 503
    assert r.json()["error"]["code"] == "oauth_not_configured"


@pytest.mark.parametrize(
    ("client_id", "client_secret"),
    [
        ("your-google-client-id", "your-google-client-secret"),  # what .env.example used to ship
        ("your-google-client-id", "GOCSPX-real-looking-secret"),  # one real half is not enough
        ("123-abc.apps.googleusercontent.com", "your-google-client-secret"),
        ("123-abc.apps.googleusercontent.com", ""),
        ("", "GOCSPX-real-looking-secret"),
        ("  ", "  "),
        ("<client id>", "<client secret>"),
    ],
)
def test_google_placeholder_credentials_are_not_configured_503(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, client_id: str, client_secret: str
) -> None:
    """Template values must never produce a consent URL pointing at a fake client id."""
    monkeypatch.setattr(settings, "GOOGLE_CLIENT_ID", client_id)
    monkeypatch.setattr(settings, "GOOGLE_CLIENT_SECRET", client_secret)
    assert settings.google_oauth_configured is False
    r = start(client)
    assert r.status_code == 503
    assert r.json()["error"]["code"] == "oauth_not_configured"
    assert "client_id" not in r.text


def test_google_real_looking_credentials_are_configured(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "GOOGLE_CLIENT_ID", "123456-abcdef.apps.googleusercontent.com")
    monkeypatch.setattr(settings, "GOOGLE_CLIENT_SECRET", "GOCSPX-AbCdEf123456")
    assert settings.google_oauth_configured is True


def test_env_example_ships_no_google_credentials() -> None:
    """Regression: the example file must not contain values the app would treat as real."""
    from pathlib import Path

    example = Path(__file__).resolve().parents[2] / ".env.example"
    if not example.exists():  # backend image / sparse checkout
        pytest.skip(".env.example not available")
    lines = [ln for ln in example.read_text().splitlines() if ln.startswith("GOOGLE_CLIENT_")]
    assert lines == ["GOOGLE_CLIENT_ID=", "GOOGLE_CLIENT_SECRET="]


def test_redirect_uri_strips_trailing_slash(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "FRONTEND_URL", "https://app.example.com/")
    assert oauth.redirect_uri() == "https://app.example.com/auth/callback"


# ------------------------------------------------------------------ callback: happy paths
def test_callback_creates_new_user(
    client: TestClient, db: Session, google_configured: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    seen = install_google(monkeypatch, google_ok())
    r = callback(client)
    assert r.status_code == 200
    tokens = r.json()
    assert tokens["token_type"] == "bearer"
    assert set(tokens) == {"access_token", "token_type"}  # refresh token is cookie-only
    lowered = r.headers["set-cookie"].lower()
    assert refresh_cookie_of(r)
    assert "httponly" in lowered and "samesite=strict" in lowered and "path=/api/v1/auth" in lowered
    user = db.scalar(select(User).where(User.google_id == "google-123"))
    assert user is not None
    assert user.email == "person@example.com"  # lower-cased
    assert user.hashed_password is None
    assert user.is_verified is True
    assert user.full_name == "Gina Google"
    assert user.avatar_url == "https://img.example/p.png"
    me = client.get(f"{API}/auth/me", headers={"Authorization": f"Bearer {tokens['access_token']}"})
    assert me.json()["email"] == "person@example.com"
    # token exchange carried the code + redirect_uri; userinfo carried the bearer token
    assert b"code=auth-code" in seen[0].content
    assert parse_qs(seen[0].content.decode())["code_verifier"] == [VERIFIER]
    assert seen[1].headers["authorization"] == "Bearer g-access"


def test_callback_links_existing_unverified_password_user(
    client: TestClient, db: Session, google_configured: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    existing = make_user(db, "person@example.com", full_name=None)
    install_google(monkeypatch, google_ok())
    assert callback(client).status_code == 200
    db.refresh(existing)
    assert existing.google_id == "google-123"
    assert existing.is_verified is True
    assert existing.hashed_password is None  # unverified password account: password is wiped
    assert existing.full_name == "Gina Google"
    assert existing.avatar_url == "https://img.example/p.png"
    assert len(db.scalars(select(User)).all()) == 1


def test_callback_does_not_overwrite_existing_profile_fields(
    client: TestClient, db: Session, google_configured: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    existing = make_user(db, "person@example.com", full_name="Keep Me", avatar_url="https://x/y")
    install_google(monkeypatch, google_ok())
    assert callback(client).status_code == 200
    db.refresh(existing)
    assert existing.full_name == "Keep Me" and existing.avatar_url == "https://x/y"


def test_callback_existing_google_user_logs_in(
    client: TestClient, db: Session, google_configured: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    make_user(db, "old@example.com", password=None, google_id="google-123")
    install_google(monkeypatch, google_ok({"email": "changed@example.com"}))
    assert callback(client).status_code == 200
    assert len(db.scalars(select(User)).all()) == 1


def test_callback_minimal_profile_without_name_or_picture(
    client: TestClient, db: Session, google_configured: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    install_google(monkeypatch, google_ok({"name": None, "picture": ""}))
    assert callback(client).status_code == 200
    user = db.scalar(select(User).where(User.google_id == "google-123"))
    assert user is not None and user.full_name is None and user.avatar_url is None


# ------------------------------------------------------------------ callback: rejections
def test_callback_unverified_email(
    client: TestClient, db: Session, google_configured: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    install_google(monkeypatch, google_ok({"email_verified": False}))
    r = callback(client)
    assert r.status_code == 401
    assert r.json()["error"]["code"] == "oauth_email_unverified"
    assert db.scalars(select(User)).all() == []


def test_callback_string_true_is_not_verified(
    client: TestClient, google_configured: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    install_google(monkeypatch, google_ok({"email_verified": "true"}))
    assert callback(client).status_code == 401


def test_callback_bad_state(
    client: TestClient, google_configured: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    seen = install_google(monkeypatch, google_ok())
    r = callback(client, state="forged")
    assert r.status_code == 401
    assert seen == []  # never talked to Google


def test_callback_state_must_be_oauth_state_type(
    client: TestClient, google_configured: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    install_google(monkeypatch, google_ok())
    r = callback(client, state=create_access_token(1))
    assert r.status_code == 401


def test_callback_expired_state(
    client: TestClient, google_configured: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    install_google(monkeypatch, google_ok())
    expired = jwt.encode(
        {
            "sub": "google-oauth",
            "type": OAUTH_STATE,
            "nonce": NONCE,
            "iss": "feedbackqr",
            "aud": "feedbackqr-api",
            "iat": datetime.now(UTC) - timedelta(minutes=11),
            "exp": datetime.now(UTC) - timedelta(seconds=5),
        },
        settings.SECRET_KEY,
        algorithm="HS256",
    )
    assert callback(client, state=expired).status_code == 401


def test_callback_missing_params_422(client: TestClient, google_configured: None) -> None:
    full = {
        "code": "c",
        "state": create_oauth_state_token(NONCE),
        "nonce": NONCE,
        "code_verifier": VERIFIER,
    }
    for missing in full:
        params = {k: v for k, v in full.items() if k != missing}
        assert client.get(CALLBACK, params=params).status_code == 422, missing


@pytest.mark.parametrize("verifier", ["v" * 42, "v" * 129, "v" * 43 + "!", "v" * 40 + " ab"])
def test_callback_malformed_verifier_422(
    client: TestClient, google_configured: None, verifier: str
) -> None:
    assert callback(client, verifier=verifier).status_code == 422


def test_callback_malformed_nonce_422(client: TestClient, google_configured: None) -> None:
    assert callback(client, nonce="short").status_code == 422


def test_callback_nonce_mismatch_400(
    client: TestClient, google_configured: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    seen = install_google(monkeypatch, google_ok())
    r = callback(client, nonce="x" * 43)
    assert r.status_code == 400
    assert r.json()["error"]["code"] == "invalid_state"
    assert seen == []  # never reached Google


def test_callback_tampered_state(
    client: TestClient, google_configured: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    seen = install_google(monkeypatch, google_ok())
    state = create_oauth_state_token(NONCE)
    tampered = state[:-3] + ("AAA" if not state.endswith("AAA") else "BBB")
    assert callback(client, state=tampered).status_code == 401
    assert seen == []


def test_callback_state_signed_with_other_key(
    client: TestClient, google_configured: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    install_google(monkeypatch, google_ok())
    now = datetime.now(UTC)
    forged = jwt.encode(
        {
            "sub": "google-oauth",
            "type": OAUTH_STATE,
            "nonce": NONCE,
            "iss": "feedbackqr",
            "aud": "feedbackqr-api",
            "iat": now,
            "exp": now + timedelta(minutes=5),
        },
        "an-attacker-key-that-is-long-enough!",
        algorithm="HS256",
    )
    assert callback(client, state=forged).status_code == 401


def test_callback_not_configured_503(client: TestClient) -> None:
    r = callback(client)
    assert r.status_code == 503
    assert r.json()["error"]["code"] == "oauth_not_configured"


def test_callback_linked_to_other_google_identity_409(
    client: TestClient, db: Session, google_configured: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    make_user(db, "person@example.com", google_id="someone-else")
    install_google(monkeypatch, google_ok())
    assert callback(client).status_code == 409


def test_callback_inactive_user(
    client: TestClient, db: Session, google_configured: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    make_user(db, "person@example.com", is_active=False)
    install_google(monkeypatch, google_ok())
    assert callback(client).status_code == 401


def test_callback_google_rejects_code(
    client: TestClient, google_configured: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    install_google(monkeypatch, lambda req: httpx.Response(400, json={"error": "invalid_grant"}))
    r = callback(client)
    assert r.status_code == 400
    assert r.json()["error"]["code"] == "oauth_invalid_code"


@pytest.mark.parametrize("token_body", [{}, {"access_token": ""}, {"access_token": 5}])
def test_callback_token_response_without_access_token(
    client: TestClient,
    google_configured: None,
    monkeypatch: pytest.MonkeyPatch,
    token_body: dict[str, Any],
) -> None:
    install_google(monkeypatch, lambda req: httpx.Response(200, json=token_body))
    r = callback(client)
    assert r.status_code == 502
    assert r.json()["error"]["code"] == "oauth_failed"


def test_callback_userinfo_error(
    client: TestClient, google_configured: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    def h(req: httpx.Request) -> httpx.Response:
        if req.url.path.endswith("/token"):
            return httpx.Response(200, json={"access_token": "t"})
        return httpx.Response(401)

    install_google(monkeypatch, h)
    r = callback(client)
    assert r.status_code == 502
    assert r.json()["error"]["code"] == "oauth_failed"


@pytest.mark.parametrize("bad", [{"sub": None}, {"email": None}, {"email": ""}, {"sub": 12}])
def test_callback_userinfo_missing_fields(
    client: TestClient,
    google_configured: None,
    monkeypatch: pytest.MonkeyPatch,
    bad: dict[str, Any],
) -> None:
    install_google(monkeypatch, google_ok(bad))
    assert callback(client).status_code == 502


def test_callback_network_error(
    client: TestClient, google_configured: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    def boom(req: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("down")

    install_google(monkeypatch, boom)
    r = callback(client)
    assert r.status_code == 502
    assert "down" not in r.text  # upstream details are never leaked


def test_callback_non_json_response(
    client: TestClient, google_configured: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    install_google(monkeypatch, lambda req: httpx.Response(200, content=b"<html>nope</html>"))
    assert callback(client).status_code == 502


# ------------------------------------------------- H-01: pre-registration takeover defence
def google_profile(email: str = "victim@example.com", gid: str = "victim-google-id") -> Any:
    from app.auth.oauth import GoogleProfile

    return GoogleProfile(
        google_id=gid, email=email, email_verified=True, full_name="Victim", avatar_url=None
    )


def test_google_link_invalidates_password_of_unverified_account(
    client: TestClient, db: Session
) -> None:
    from app.services import auth_service

    # attacker registered the victim's address first (email is never verified at signup)
    attacker = client.post(
        f"{API}/auth/register",
        json={"email": "victim@example.com", "password": "attacker-chosen-pw"},
    )
    assert attacker.status_code == 201
    login = {"username": "victim@example.com", "password": "attacker-chosen-pw"}
    assert client.post(f"{API}/auth/login", data=login).status_code == 200  # works pre-link

    auth_service.google_login(db, google_profile())

    assert client.post(f"{API}/auth/login", data=login).status_code == 401
    user = db.scalar(select(User).where(User.email == "victim@example.com"))
    assert user is not None
    assert user.hashed_password is None
    assert user.is_verified is True and user.google_id == "victim-google-id"


def test_google_link_revokes_all_refresh_tokens_of_unverified_account(
    client: TestClient, db: Session
) -> None:
    from app.models import RefreshToken
    from app.services import auth_service

    client.post(
        f"{API}/auth/register",
        json={"email": "victim@example.com", "password": "attacker-password-1"},
    )
    tokens = [
        refresh_cookie_of(
            client.post(
                f"{API}/auth/login",
                data={"username": "victim@example.com", "password": "attacker-password-1"},
            )
        )
        for _ in range(2)
    ]
    assert db.scalars(select(RefreshToken).where(RefreshToken.revoked.is_(False))).all()

    result = auth_service.google_login(db, google_profile())

    old_rows = db.scalars(select(RefreshToken)).all()
    new_hash = auth_service.hash_token(result.refresh_token)
    assert len(old_rows) == 3
    assert all(r.revoked for r in old_rows if r.token_hash != new_hash)
    for t in tokens:  # the attacker's stolen refresh tokens are dead
        assert post_refresh(client, t).status_code == 401


def test_google_link_keeps_password_of_verified_account(db: Session) -> None:
    from app.auth.jwt import verify_password
    from app.services import auth_service

    existing = make_user(db, "victim@example.com", password="real-password-long", is_verified=True)
    auth_service.google_login(db, google_profile())
    db.refresh(existing)
    assert existing.hashed_password is not None
    assert verify_password("real-password-long", existing.hashed_password)
    assert existing.google_id == "victim-google-id"


def test_google_login_for_existing_google_user_is_unaffected(
    db: Session, caplog: pytest.LogCaptureFixture
) -> None:
    from app.models import RefreshToken
    from app.services import auth_service

    existing = make_user(
        db, "victim@example.com", password=None, google_id="victim-google-id", is_verified=True
    )
    first = auth_service.google_login(db, google_profile())
    with caplog.at_level("WARNING"):
        second = auth_service.google_login(db, google_profile())
    assert first.refresh_token != second.refresh_token
    rows = db.scalars(select(RefreshToken).where(RefreshToken.user_id == existing.id)).all()
    assert len(rows) == 2 and not any(r.revoked for r in rows)  # nothing revoked
    assert "credentials reset" not in caplog.text


def test_google_link_logs_user_id_only(db: Session, caplog: pytest.LogCaptureFixture) -> None:
    from app.services import auth_service

    existing = make_user(db, "victim@example.com", password="attacker-password-1")
    with caplog.at_level("WARNING"):
        auth_service.google_login(db, google_profile())
    assert f"user_id={existing.id}" in caplog.text
    assert "victim@example.com" not in caplog.text
