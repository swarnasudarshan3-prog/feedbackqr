"""Exceptions, handlers, config parsing, health, CORS, jwt and password helpers."""

import logging
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.auth import jwt as jwt_helpers
from app.config import Settings
from app.exceptions import (
    AppException,
    ConflictError,
    ForbiddenError,
    NotFoundError,
    UnauthorizedError,
)
from app.models import Form, User
from app.services import analytics_service
from tests.conftest import API, PASSWORD


# ------------------------------------------------------------------------------ health
def test_health(client: TestClient) -> None:
    r = client.get("/health")
    assert r.status_code == 200 and r.json() == {"status": "healthy"}


# --------------------------------------------------------------------- error JSON shape
def assert_error(r: Any, status: int, code: str) -> dict[str, Any]:
    assert r.status_code == status
    body = r.json()
    assert set(body) == {"error"}
    assert set(body["error"]) == {"code", "message"}
    assert body["error"]["code"] == code
    assert isinstance(body["error"]["message"], str) and body["error"]["message"]
    return body["error"]  # type: ignore[no-any-return]


def test_404_for_missing_resource(client: TestClient, headers: dict[str, str]) -> None:
    err = assert_error(client.get(f"{API}/forms/999", headers=headers), 404, "not_found")
    assert err["message"] == "Form"


def test_404_for_unknown_route(client: TestClient) -> None:
    assert_error(client.get("/definitely/not/here"), 404, "http_404")


def test_405_wrong_method(client: TestClient) -> None:
    assert_error(client.post("/health"), 405, "http_405")


def test_422_validation_shape(client: TestClient) -> None:
    r = client.post(f"{API}/auth/register", json={"email": "bad", "password": "x"})
    err = assert_error(r, 422, "validation_error")
    assert "email" in err["message"] and "password" in err["message"]
    assert "body" not in err["message"].split(":")[0]


def test_422_invalid_json_body(client: TestClient) -> None:
    r = client.post(
        f"{API}/auth/register", content=b"{not json", headers={"content-type": "application/json"}
    )
    assert_error(r, 422, "validation_error")


def test_401_shape_and_www_authenticate(client: TestClient) -> None:
    r = client.get(f"{API}/auth/me")
    assert_error(r, 401, "unauthorized")
    assert r.headers["www-authenticate"] == "Bearer"


def test_429_shape(client: TestClient) -> None:
    for _ in range(10):
        client.post(f"{API}/auth/login", data={"username": "x@example.com", "password": "nope"})
    r = client.post(f"{API}/auth/login", data={"username": "x", "password": "y"})
    err = assert_error(r, 429, "rate_limited")
    # user-facing text, without slowapi's internals ("429: 10 per 1 minute")
    assert err["message"] == "Too many requests. Please wait a moment and try again."
    assert "429" not in err["message"] and "per 1 minute" not in err["message"]
    # Retry-After: whole seconds, the length of the limit window (login is 10/minute)
    assert r.headers["retry-after"] == "60"


def test_retry_after_falls_back_when_limit_is_unknown() -> None:
    from app.exceptions import _retry_after_seconds

    assert _retry_after_seconds(Exception("no limit attached")) == 60


def test_500_shape_hides_internals(
    raw_client: TestClient,
    headers: dict[str, str],
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    def boom(*a: Any, **k: Any) -> None:
        raise RuntimeError("SECRET internal detail")

    monkeypatch.setattr(analytics_service, "get_overview", boom)
    with caplog.at_level(logging.ERROR):
        r = raw_client.get(f"{API}/analytics/overview", headers=headers)
    err = assert_error(r, 500, "internal_error")
    assert err["message"] == "Internal server error"
    assert "SECRET" not in r.text
    assert "SECRET internal detail" in caplog.text  # but it is logged server-side


def test_app_exception_subclasses() -> None:
    cases = [
        (NotFoundError(), 404, "not_found"),
        (ConflictError(), 409, "conflict"),
        (UnauthorizedError(), 401, "unauthorized"),
        (ForbiddenError(), 403, "forbidden"),
        (AppException("x"), 400, "app_error"),
        (NotFoundError("Thing", code="custom"), 404, "custom"),
    ]
    for exc, status, code in cases:
        assert (exc.status_code, exc.code) == (status, code)
        assert isinstance(exc, AppException)
    assert str(NotFoundError("Thing")) == "Thing" and NotFoundError("Thing").message == "Thing"


def test_forbidden_error_is_rendered(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, headers: dict[str, str]
) -> None:
    def deny(*a: Any, **k: Any) -> None:
        raise ForbiddenError("nope")

    monkeypatch.setattr(analytics_service, "get_overview", deny)
    err = assert_error(client.get(f"{API}/analytics/overview", headers=headers), 403, "forbidden")
    assert err["message"] == "nope"


def test_no_hashed_password_or_token_hash_in_any_user_payload(
    client: TestClient, headers: dict[str, str]
) -> None:
    body = client.get(f"{API}/auth/me", headers=headers).text
    assert "hashed_password" not in body and "token_hash" not in body


# ----------------------------------------------------------------------------- config
def make_settings(monkeypatch: pytest.MonkeyPatch, **env: str) -> Settings:
    for key in ("ALLOWED_ORIGINS", "ANTHROPIC_API_KEY"):
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setenv("DATABASE_URL", "sqlite://")
    monkeypatch.setenv("SECRET_KEY", "k")
    for key, value in env.items():
        monkeypatch.setenv(key, value)
    return Settings(_env_file=None)  # type: ignore[call-arg]


def test_allowed_origins_json_list(monkeypatch: pytest.MonkeyPatch) -> None:
    s = make_settings(monkeypatch, ALLOWED_ORIGINS='["http://a.test", "https://b.test"]')
    assert s.ALLOWED_ORIGINS == ["http://a.test", "https://b.test"]


def test_allowed_origins_comma_string(monkeypatch: pytest.MonkeyPatch) -> None:
    s = make_settings(monkeypatch, ALLOWED_ORIGINS="http://a.test, https://b.test ,,")
    assert s.ALLOWED_ORIGINS == ["http://a.test", "https://b.test"]


def test_allowed_origins_single_value(monkeypatch: pytest.MonkeyPatch) -> None:
    assert make_settings(monkeypatch, ALLOWED_ORIGINS="http://only.test").ALLOWED_ORIGINS == [
        "http://only.test"
    ]


def test_allowed_origins_default(monkeypatch: pytest.MonkeyPatch) -> None:
    assert make_settings(monkeypatch).ALLOWED_ORIGINS == ["http://localhost:3000"]


def test_allowed_origins_non_string_passthrough() -> None:
    s = Settings(
        _env_file=None,
        DATABASE_URL="sqlite://",
        SECRET_KEY="k",  # type: ignore[call-arg]
        ALLOWED_ORIGINS=["http://x.test"],
    )
    assert s.ALLOWED_ORIGINS == ["http://x.test"]


def test_settings_defaults(monkeypatch: pytest.MonkeyPatch) -> None:
    s = make_settings(monkeypatch)
    assert s.ALGORITHM == "HS256" and s.ANTHROPIC_API_KEY == ""
    assert s.SENTIMENT_MODEL and s.APP_NAME == "FeedbackQR"


def test_settings_require_database_url_and_secret(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.delenv("SECRET_KEY", raising=False)
    with pytest.raises(ValidationError):
        Settings(_env_file=None)  # type: ignore[call-arg]


# ------------------------------------------------------------------------------ CORS
def test_cors_preflight_allows_credentials_and_csrf_header(client: TestClient) -> None:
    r = client.options(
        f"{API}/auth/refresh",
        headers={
            "Origin": "http://localhost:3000",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "x-requested-with,authorization,content-type",
        },
    )
    assert r.status_code == 200
    assert r.headers["access-control-allow-origin"] == "http://localhost:3000"  # never "*"
    assert r.headers["access-control-allow-credentials"] == "true"
    allowed = r.headers["access-control-allow-headers"].lower()
    assert "x-requested-with" in allowed and "authorization" in allowed
    assert "content-type" in allowed


def test_cors_actual_response_carries_credentials_and_cookie(
    client: TestClient, user: User
) -> None:
    r = client.post(
        f"{API}/auth/login",
        data={"username": user.email, "password": PASSWORD},
        headers={"Origin": "http://localhost:3000"},
    )
    assert r.status_code == 200
    assert r.headers["access-control-allow-origin"] == "http://localhost:3000"
    assert r.headers["access-control-allow-credentials"] == "true"
    assert "refresh_token=" in r.headers["set-cookie"]


def test_cors_error_response_still_carries_set_cookie(client: TestClient) -> None:
    r = client.post(
        f"{API}/auth/refresh",
        headers={"Origin": "http://localhost:3000", "X-Requested-With": "FeedbackQR"},
    )
    assert r.status_code == 401
    assert r.headers["access-control-allow-credentials"] == "true"
    assert "max-age=0" in r.headers["set-cookie"].lower()


def test_wildcard_allowed_origin_is_rejected_at_startup(monkeypatch: pytest.MonkeyPatch) -> None:
    with pytest.raises(ValidationError):
        make_settings(monkeypatch, ALLOWED_ORIGINS="*")


def test_cors_allows_configured_origin(client: TestClient) -> None:
    r = client.options(
        f"{API}/forms",
        headers={
            "Origin": "http://localhost:3000",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "authorization",
        },
    )
    assert r.status_code == 200
    assert r.headers["access-control-allow-origin"] == "http://localhost:3000"
    assert r.headers["access-control-allow-credentials"] == "true"


def test_cors_rejects_unknown_origin(client: TestClient) -> None:
    r = client.options(
        f"{API}/forms",
        headers={"Origin": "http://evil.test", "Access-Control-Request-Method": "GET"},
    )
    assert "access-control-allow-origin" not in r.headers


# --------------------------------------------------------------------------- jwt helpers
def test_password_hash_roundtrip() -> None:
    hashed = jwt_helpers.hash_password("s3cretpass")
    assert hashed != "s3cretpass" and hashed.startswith("$argon2id$")
    assert jwt_helpers.verify_password("s3cretpass", hashed) is True
    assert jwt_helpers.verify_password("wrong", hashed) is False


def test_password_hash_is_salted() -> None:
    assert jwt_helpers.hash_password("same") != jwt_helpers.hash_password("same")


def test_verify_password_without_hash_or_with_garbage_hash() -> None:
    assert jwt_helpers.verify_password("x", None) is False
    assert jwt_helpers.verify_password("x", "") is False
    assert jwt_helpers.verify_password("x", "not-an-argon2-hash") is False


def test_verify_password_with_legacy_bcrypt_hash_is_false_not_an_error() -> None:
    legacy = "$2b$12$C6UzMDM.H6dfI/f/IKcEeO5X3OZ4OZ6Z1OBjXfG6h5lU9nPz5C0/e"
    assert jwt_helpers.verify_password("anything", legacy) is False


def test_verify_password_missing_hash_still_does_hashing_work(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[str] = []
    real = jwt_helpers._hasher.verify

    def spy(password: str | bytes, hash: str | bytes) -> bool:
        calls.append("verify")
        return real(password, hash)

    monkeypatch.setattr(jwt_helpers._hasher, "verify", spy)
    assert jwt_helpers.verify_password("x", None) is False
    assert calls == ["verify"]  # dummy-hash verification burns comparable time


def test_production_hasher_uses_library_defaults() -> None:
    import argon2
    from pwdlib import PasswordHash

    hashed = PasswordHash.recommended().hash("x")
    assert f"m={argon2.DEFAULT_MEMORY_COST},t={argon2.DEFAULT_TIME_COST}" in hashed
    assert hashed.startswith("$argon2id$")


def test_hash_token_is_deterministic_sha256() -> None:
    assert jwt_helpers.hash_token("abc") == jwt_helpers.hash_token("abc")
    assert len(jwt_helpers.hash_token("abc")) == 64
    assert jwt_helpers.hash_token("abc") != jwt_helpers.hash_token("abd")


def test_decode_token_type_checks() -> None:
    access = jwt_helpers.create_access_token(7)
    assert jwt_helpers.get_subject_id(jwt_helpers.decode_token(access, jwt_helpers.ACCESS)) == 7
    with pytest.raises(UnauthorizedError):
        jwt_helpers.decode_token(access, jwt_helpers.REFRESH)
    refresh, expires = jwt_helpers.create_refresh_token(7)
    payload = jwt_helpers.decode_token(refresh, jwt_helpers.REFRESH)
    assert payload["jti"] and expires.tzinfo is not None
    state = jwt_helpers.create_oauth_state_token("n" * 43)
    with pytest.raises(UnauthorizedError):
        jwt_helpers.decode_token(state, jwt_helpers.ACCESS)
    with pytest.raises(UnauthorizedError):
        jwt_helpers.decode_token("junk", jwt_helpers.ACCESS)


@pytest.mark.parametrize("payload", [{}, {"sub": None}, {"sub": "x"}, {"sub": [1]}])
def test_get_subject_id_rejects_bad_payloads(payload: dict[str, Any]) -> None:
    with pytest.raises(UnauthorizedError):
        jwt_helpers.get_subject_id(payload)


# ----------------------------------------------------------------------------- misc
def test_openapi_schema_builds(client: TestClient) -> None:
    r = client.get("/openapi.json")
    assert r.status_code == 200
    paths = r.json()["paths"]
    for p in (
        "/api/v1/auth/login",
        "/api/v1/forms/{form_id}/qr",
        "/api/v1/public/forms/{slug}/responses",
        "/api/v1/analytics/overview",
        "/api/v1/responses/{response_id}/analyze",
    ):
        assert p in paths


def test_dependency_override_cleanup_between_tests(db: Any, form: Form) -> None:
    from app.main import app

    assert app.dependency_overrides == {}


# ----------------------------------------------------- H-02: SECRET_KEY guard
STRONG_KEY = "k7Vx9mQ2pL4zR8tN1bW6yH3cJ5dF0gXa-aZq"  # 37 chars, no placeholder marker


def guarded(**kwargs: Any) -> Settings:
    return Settings(_env_file=None, DATABASE_URL="sqlite://", **kwargs)  # type: ignore[call-arg]


@pytest.mark.parametrize("environment", ["production", "staging", "PRODUCTION", ""])
@pytest.mark.parametrize(
    "key",
    [
        "short",  # < 32 chars
        "x" * 31,
        "please-CHANGE-ME-" + "x" * 30,
        "changeme" + "x" * 30,
        "your-secret-" + "x" * 30,
        "my-Secret-Key-" + "x" * 30,
        "a-PLACEHOLDER-" + "x" * 30,
        "an-Example-" + "x" * 30,
    ],
)
def test_weak_secret_key_refuses_to_boot_outside_dev(environment: str, key: str) -> None:
    with pytest.raises(ValidationError) as exc:
        guarded(SECRET_KEY=key, ENVIRONMENT=environment)
    assert "input_value" not in str(exc.value)  # the key is never echoed
    assert "x" * 31 not in str(exc.value)


def test_strong_secret_key_boots_in_production() -> None:
    assert guarded(SECRET_KEY=STRONG_KEY, ENVIRONMENT="production").ENVIRONMENT == "production"


@pytest.mark.parametrize("environment", ["development", "test", "Test"])
def test_weak_secret_key_only_warns_in_dev_and_test(
    environment: str, caplog: pytest.LogCaptureFixture
) -> None:
    with caplog.at_level(logging.WARNING, logger="app.config"):
        s = guarded(SECRET_KEY="change-me", ENVIRONMENT=environment)
    assert s.SECRET_KEY == "change-me"
    assert "SECRET_KEY is a placeholder" in caplog.text
    assert "change-me" not in caplog.text


def test_strong_secret_key_logs_no_warning(caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level(logging.WARNING, logger="app.config"):
        guarded(SECRET_KEY=STRONG_KEY, ENVIRONMENT="development")
    assert "SECRET_KEY" not in caplog.text


def test_environment_defaults_to_development(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("ENVIRONMENT", raising=False)
    assert make_settings(monkeypatch).ENVIRONMENT == "development"


# ------------------------------------------------------------ refresh cookie Secure setting
@pytest.mark.parametrize(
    ("environment", "setting", "expected"),
    [
        ("production", "auto", True),
        ("staging", "auto", True),
        ("development", "auto", False),
        ("test", "auto", False),
        ("Development", "auto", False),
        ("development", "true", True),
        ("test", "true", True),
        ("production", "false", False),
        ("production", "true", True),
    ],
)
def test_refresh_cookie_secure_modes(
    monkeypatch: pytest.MonkeyPatch, environment: str, setting: str, expected: bool
) -> None:
    s = make_settings(
        monkeypatch,
        ENVIRONMENT=environment,
        REFRESH_COOKIE_SECURE=setting,
        SECRET_KEY="k9fQx2LmZpR7vT4wYb8nUc3JdHs6GaE1o",
    )
    assert s.refresh_cookie_secure is expected


@pytest.mark.parametrize("bad", ["yes", "True", "1", "", "always"])
def test_refresh_cookie_secure_rejects_other_values(
    monkeypatch: pytest.MonkeyPatch, bad: str
) -> None:
    with pytest.raises(ValidationError):
        make_settings(monkeypatch, REFRESH_COOKIE_SECURE=bad)
