"""Password reset: forgot-password, reset-password, email delivery."""

import smtplib
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.jwt import hash_token, verify_password
from app.config import settings
from app.models import PasswordResetToken, RefreshToken, User
from app.routers.auth import FORGOT_PASSWORD_MESSAGE
from app.services import email_service, password_reset_service
from tests.conftest import API, PASSWORD, make_user, post_refresh

NEW_PASSWORD = "a-brand-new-passphrase"


@pytest.fixture
def sent(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, str]]:
    """Captures (address, link) instead of sending email."""
    box: list[tuple[str, str]] = []
    monkeypatch.setattr(
        email_service, "send_password_reset_email", lambda to, link: box.append((to, link)) or True
    )
    return box


def token_from(link: str) -> str:
    assert "#token=" in link and "?" not in link  # token only in the fragment
    return link.split("#token=", 1)[1]


def request_link(client: TestClient, sent: list[tuple[str, str]], email: str) -> str:
    r = client.post(f"{API}/auth/forgot-password", json={"email": email})
    assert r.status_code == 202
    assert sent, "expected an email to be queued"
    return sent[-1][1]


def reset(client: TestClient, token: str, password: str = NEW_PASSWORD) -> Any:
    return client.post(f"{API}/auth/reset-password", json={"token": token, "password": password})


def login(client: TestClient, email: str, password: str) -> Any:
    return client.post(f"{API}/auth/login", data={"username": email, "password": password})


class TestForgotPassword:
    def test_known_account_gets_a_link(
        self, client: TestClient, user: User, sent: list[tuple[str, str]]
    ) -> None:
        r = client.post(f"{API}/auth/forgot-password", json={"email": "OWNER@example.com "})
        assert r.status_code == 202
        assert r.json() == {"message": FORGOT_PASSWORD_MESSAGE}
        assert [to for to, _ in sent] == [user.email]
        assert sent[0][1].startswith("http://localhost:3000/reset-password#token=")

    def test_unknown_account_gets_the_identical_answer_and_no_email(
        self, client: TestClient, user: User, sent: list[tuple[str, str]]
    ) -> None:
        known = client.post(f"{API}/auth/forgot-password", json={"email": user.email})
        unknown = client.post(f"{API}/auth/forgot-password", json={"email": "nobody@example.com"})
        assert (known.status_code, known.json()) == (unknown.status_code, unknown.json())
        assert len(sent) == 1  # only the real account

    def test_disabled_account_gets_nothing(
        self, client: TestClient, db: Session, sent: list[tuple[str, str]]
    ) -> None:
        make_user(db, "off@example.com", is_active=False)
        assert (
            client.post(
                f"{API}/auth/forgot-password", json={"email": "off@example.com"}
            ).status_code
            == 202
        )
        assert sent == []

    def test_google_only_account_can_set_a_password(
        self, client: TestClient, db: Session, sent: list[tuple[str, str]]
    ) -> None:
        g = make_user(db, "g@example.com", password=None, google_id="gid-1", is_verified=True)
        token = token_from(request_link(client, sent, g.email))
        assert reset(client, token).status_code == 204
        assert login(client, g.email, NEW_PASSWORD).status_code == 200

    def test_token_is_stored_hashed_only(
        self, client: TestClient, db: Session, user: User, sent: list[tuple[str, str]]
    ) -> None:
        token = token_from(request_link(client, sent, user.email))
        row = db.scalars(select(PasswordResetToken)).one()
        assert row.token_hash == hash_token(token) and token not in row.token_hash
        expires = row.expires_at if row.expires_at.tzinfo else row.expires_at.replace(tzinfo=UTC)
        delta = expires - datetime.now(UTC)
        assert timedelta(minutes=settings.PASSWORD_RESET_EXPIRE_MINUTES - 1) < delta
        assert delta <= timedelta(minutes=settings.PASSWORD_RESET_EXPIRE_MINUTES)

    def test_second_request_within_a_minute_sends_nothing_but_answers_the_same(
        self, client: TestClient, user: User, sent: list[tuple[str, str]]
    ) -> None:
        request_link(client, sent, user.email)
        r = client.post(f"{API}/auth/forgot-password", json={"email": user.email})
        assert r.status_code == 202 and r.json() == {"message": FORGOT_PASSWORD_MESSAGE}
        assert len(sent) == 1

    def test_a_newer_link_supersedes_the_older_one(
        self, client: TestClient, db: Session, user: User, sent: list[tuple[str, str]]
    ) -> None:
        old = token_from(request_link(client, sent, user.email))
        row = db.scalars(select(PasswordResetToken)).one()
        row.created_at = datetime.now(UTC) - timedelta(minutes=5)  # past the throttle window
        db.commit()
        new = token_from(request_link(client, sent, user.email))
        assert old != new
        assert reset(client, old).status_code == 400
        assert reset(client, new).status_code == 204

    def test_validation_and_rate_limit(
        self, client: TestClient, sent: list[tuple[str, str]]
    ) -> None:
        assert (
            client.post(f"{API}/auth/forgot-password", json={"email": "not-an-email"}).status_code
            == 422
        )
        statuses = [
            client.post(
                f"{API}/auth/forgot-password", json={"email": f"x{i}@example.com"}
            ).status_code
            for i in range(7)
        ]
        assert statuses[:4] == [202] * 4 and 429 in statuses


class TestResetPassword:
    def test_full_flow_changes_the_password(
        self, client: TestClient, user: User, sent: list[tuple[str, str]]
    ) -> None:
        token = token_from(request_link(client, sent, user.email))
        r = reset(client, token)
        assert r.status_code == 204 and r.content == b""
        assert login(client, user.email, PASSWORD).status_code == 401
        assert login(client, user.email, NEW_PASSWORD).status_code == 200

    def test_token_works_only_once(
        self, client: TestClient, user: User, sent: list[tuple[str, str]]
    ) -> None:
        token = token_from(request_link(client, sent, user.email))
        assert reset(client, token).status_code == 204
        again = reset(client, token, "yet-another-passphrase-1")
        assert again.status_code == 400
        assert again.json()["error"]["code"] == "invalid_reset_token"
        assert login(client, user.email, NEW_PASSWORD).status_code == 200

    def test_expired_token_is_rejected(
        self, client: TestClient, db: Session, user: User, sent: list[tuple[str, str]]
    ) -> None:
        token = token_from(request_link(client, sent, user.email))
        row = db.scalars(select(PasswordResetToken)).one()
        row.expires_at = datetime.now(UTC) - timedelta(seconds=1)
        db.commit()
        r = reset(client, token)
        assert r.status_code == 400 and r.json()["error"]["code"] == "invalid_reset_token"
        assert login(client, user.email, PASSWORD).status_code == 200

    def test_unknown_and_malformed_tokens_are_rejected(
        self, client: TestClient, user: User
    ) -> None:
        assert reset(client, "x" * 43).json()["error"]["code"] == "invalid_reset_token"
        assert reset(client, "short").status_code == 422
        assert (
            client.post(f"{API}/auth/reset-password", json={"password": NEW_PASSWORD}).status_code
            == 422
        )

    def test_password_rules_match_registration(
        self, client: TestClient, db: Session, user: User, sent: list[tuple[str, str]]
    ) -> None:
        token = token_from(request_link(client, sent, user.email))
        assert reset(client, token, "a" * 14).status_code == 422
        assert reset(client, token, "a" * 129).status_code == 422
        assert reset(client, token, "valid-passphrase\x00nul").status_code == 422
        # a rejected password must not burn the token
        assert reset(client, token, "a" * 15).status_code == 204

    def test_all_sessions_are_revoked_and_the_cookie_cleared(
        self, client: TestClient, db: Session, user: User, sent: list[tuple[str, str]]
    ) -> None:
        logged_in = login(client, user.email, PASSWORD)
        cookie = logged_in.cookies.get("refresh_token")
        assert cookie and post_refresh(client, cookie).status_code == 200
        cookie = client.cookies.get("refresh_token") or cookie
        token = token_from(request_link(client, sent, user.email))
        r = reset(client, token)
        assert r.status_code == 204
        assert "refresh_token=" in r.headers.get("set-cookie", "")  # cleared
        assert db.scalars(select(RefreshToken).where(RefreshToken.revoked.is_(False))).all() == []
        assert post_refresh(client, cookie).status_code == 401

    def test_unverified_preregistered_account_becomes_verified(
        self, client: TestClient, db: Session, sent: list[tuple[str, str]]
    ) -> None:
        u = make_user(db, "pre@example.com", is_verified=False)
        reset(client, token_from(request_link(client, sent, u.email)))
        db.refresh(u)
        assert u.is_verified is True
        assert verify_password(NEW_PASSWORD, u.hashed_password)

    def test_disabled_account_cannot_reset(
        self, client: TestClient, db: Session, user: User, sent: list[tuple[str, str]]
    ) -> None:
        token = token_from(request_link(client, sent, user.email))
        user.is_active = False
        db.commit()
        assert reset(client, token).status_code == 400

    def test_lost_race_for_the_token_is_rejected(
        self, db: Session, user: User, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        issued = password_reset_service.request_reset(db, user.email)
        assert issued is not None
        _, token = issued

        class _Lost:
            rowcount = 0

        real_execute = db.execute
        calls = {"n": 0}

        def fake_execute(stmt: Any, *a: Any, **k: Any) -> Any:
            calls["n"] += 1
            return _Lost() if calls["n"] == 1 else real_execute(stmt, *a, **k)

        monkeypatch.setattr(db, "execute", fake_execute)
        with pytest.raises(Exception) as exc:
            password_reset_service.reset_password(db, token, NEW_PASSWORD)
        assert getattr(exc.value, "code", "") == "invalid_reset_token"

    def test_rate_limited(self, client: TestClient) -> None:
        codes = [reset(client, "y" * 43).status_code for _ in range(12)]
        assert codes[:10] == [400] * 10 and 429 in codes[10:]


class TestEmailDelivery:
    @pytest.fixture
    def smtp_env(self, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setattr(settings, "SMTP_HOST", "smtp.mail.test")
        monkeypatch.setattr(settings, "SMTP_FROM", "noreply@mail.test")
        monkeypatch.setattr(settings, "SMTP_USERNAME", "smtp-user")
        monkeypatch.setattr(settings, "SMTP_PASSWORD", "smtp-secret-value")

    def test_unconfigured_smtp_sends_nothing_and_logs_no_secrets(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        with caplog.at_level("WARNING"):
            ok = email_service.send_password_reset_email("a@example.com", "http://x/#token=SECRET")
        assert ok is False
        assert "SECRET" not in caplog.text and "a@example.com" not in caplog.text

    def test_sends_via_starttls_with_login(
        self, smtp_env: None, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        events: list[Any] = []

        class FakeSMTP:
            def __init__(self, host: str, port: int, timeout: int) -> None:
                events.append(("connect", host, port))

            def __enter__(self) -> "FakeSMTP":
                return self

            def __exit__(self, *a: Any) -> None:
                return None

            def starttls(self, context: Any) -> None:
                events.append("starttls")

            def login(self, user: str, password: str) -> None:
                events.append(("login", user))

            def send_message(self, message: Any) -> None:
                events.append(("send", message["To"], message["From"], message.get_content()))

        monkeypatch.setattr(smtplib, "SMTP", FakeSMTP)
        link = "http://localhost:3000/reset-password#token=abc"
        assert email_service.send_password_reset_email("to@example.com", link) is True
        assert events[0] == ("connect", "smtp.mail.test", 587)
        assert events[1:3] == ["starttls", ("login", "smtp-user")]
        kind, to, sender, body = events[3]
        assert (kind, to, sender) == ("send", "to@example.com", "noreply@mail.test")
        assert link in body and "30 minutes" in body

    def test_implicit_tls_on_port_465(
        self, smtp_env: None, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(settings, "SMTP_PORT", 465)
        used: list[str] = []

        class FakeSSL:
            def __init__(self, host: str, port: int, timeout: int, context: Any) -> None:
                used.append("ssl")

            def __enter__(self) -> "FakeSSL":
                return self

            def __exit__(self, *a: Any) -> None:
                return None

            def login(self, user: str, password: str) -> None: ...
            def send_message(self, message: Any) -> None:
                used.append("sent")

        monkeypatch.setattr(smtplib, "SMTP_SSL", FakeSSL)
        assert email_service.send_password_reset_email("to@example.com", "http://x") is True
        assert used == ["ssl", "sent"]

    def test_failure_is_swallowed_and_not_logged_with_details(
        self, smtp_env: None, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
    ) -> None:
        def boom(*a: Any, **k: Any) -> Any:
            raise smtplib.SMTPAuthenticationError(535, b"bad creds smtp-secret-value")

        monkeypatch.setattr(smtplib, "SMTP", boom)
        with caplog.at_level("ERROR"):
            ok = email_service.send_password_reset_email("to@example.com", "http://x/#token=SECRET")
        assert ok is False
        assert "smtp-secret-value" not in caplog.text and "SECRET" not in caplog.text
        assert "to@example.com" not in caplog.text

    def test_smtp_configured_ignores_placeholders(self, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setattr(settings, "SMTP_HOST", "your-smtp-host")
        monkeypatch.setattr(settings, "SMTP_FROM", "noreply@mail.test")
        assert settings.smtp_configured is False
        monkeypatch.setattr(settings, "SMTP_HOST", "smtp.mail.test")
        assert settings.smtp_configured is True

    def test_endpoint_works_end_to_end_with_smtp_unconfigured(
        self, client: TestClient, user: User
    ) -> None:
        r = client.post(f"{API}/auth/forgot-password", json={"email": user.email})
        assert r.status_code == 202 and r.json() == {"message": FORGOT_PASSWORD_MESSAGE}
