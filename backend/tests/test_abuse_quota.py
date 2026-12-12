"""Per-owner daily cap on model calls (M-05): usage_service + every path that calls the model."""

import json
import logging
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import Settings, settings
from app.models import AnalysisUsage, Form, FormStatus, Response, SentimentLabel, User
from app.services import sentiment_service as svc
from app.services import usage_service
from tests.conftest import API, REAL_ANALYZE_TASK, make_form, make_response, make_user

GOOD = {"label": "positive", "score": 0.8, "summary": "Loved it", "themes": ["food"]}
QUOTA_MESSAGE = "Daily analysis limit reached. Try again tomorrow."


class CountingClient:
    def __init__(self, error: Exception | None = None) -> None:
        self.calls = 0
        self.error = error
        self.messages = SimpleNamespace(create=self._create)

    def _create(self, **kwargs: Any) -> Any:
        self.calls += 1
        if self.error is not None:
            raise self.error
        return SimpleNamespace(
            content=[SimpleNamespace(type="text", text=json.dumps(GOOD))], stop_reason="end_turn"
        )


@pytest.fixture
def model(monkeypatch: pytest.MonkeyPatch, anthropic_key: None) -> CountingClient:
    client = CountingClient()
    monkeypatch.setattr(svc, "get_client", lambda: client)
    return client


@pytest.fixture
def cap(monkeypatch: pytest.MonkeyPatch) -> Any:
    def set_cap(value: int) -> None:
        monkeypatch.setattr(settings, "ANALYSIS_DAILY_CAP_PER_USER", value)

    return set_cap


def text_form(db: Session, user: User) -> Form:
    return make_form(
        db,
        user,
        status=FormStatus.published,
        questions=[{"type": "rating", "label": "Rate"}, {"type": "text", "label": "Comments"}],
    )


def usage_rows(db: Session) -> list[AnalysisUsage]:
    db.expire_all()
    return list(db.scalars(select(AnalysisUsage).order_by(AnalysisUsage.id)).all())


# ------------------------------------------------------------------ usage_service
def test_try_consume_counts_up_to_the_cap_then_refuses(db: Session, user: User, cap: Any) -> None:
    cap(3)
    assert [usage_service.try_consume(db, user.id) for _ in range(5)] == [True] * 3 + [False] * 2
    rows = usage_rows(db)
    assert len(rows) == 1 and rows[0].calls == 3 and rows[0].user_id == user.id


def test_try_consume_leaves_no_transaction_open(db: Session, user: User, cap: Any) -> None:
    cap(1)
    usage_service.try_consume(db, user.id)
    assert not db.in_transaction()
    usage_service.try_consume(db, user.id)  # refused path
    assert not db.in_transaction()


def test_try_consume_is_per_user_and_per_utc_day(db: Session, user: User, cap: Any) -> None:
    cap(1)
    other = make_user(db, "second@example.com")
    now = datetime(2026, 1, 1, 23, 59, tzinfo=UTC)
    assert usage_service.try_consume(db, user.id, now)
    assert not usage_service.try_consume(db, user.id, now)
    assert usage_service.try_consume(db, other.id, now)  # other owner unaffected
    assert usage_service.try_consume(db, user.id, now + timedelta(minutes=2))  # next UTC day
    assert sorted((r.user_id, r.day.isoformat()) for r in usage_rows(db)) == sorted(
        [(user.id, "2026-01-01"), (other.id, "2026-01-01"), (user.id, "2026-01-02")]
    )


def test_insert_race_retries_the_update_once(
    db: Session, user: User, cap: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Another worker created today's row between our UPDATE and INSERT."""
    cap(5)
    db.add(AnalysisUsage(user_id=user.id, day=datetime.now(UTC).date(), calls=1))
    db.commit()
    real = usage_service._increment
    attempts: list[int] = []

    def flaky(*args: Any) -> bool:
        attempts.append(1)
        return False if len(attempts) == 1 else real(*args)  # first UPDATE misses the row

    monkeypatch.setattr(usage_service, "_increment", flaky)
    monkeypatch.setattr(usage_service, "_row_exists", lambda *a: False)
    assert usage_service.try_consume(db, user.id) is True
    assert len(attempts) == 2
    assert usage_rows(db)[0].calls == 2


def test_insert_race_at_cap_is_refused(
    db: Session, user: User, cap: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    cap(1)
    db.add(AnalysisUsage(user_id=user.id, day=datetime.now(UTC).date(), calls=1))
    db.commit()
    monkeypatch.setattr(usage_service, "_row_exists", lambda *a: False)
    assert usage_service.try_consume(db, user.id) is False
    assert not db.in_transaction()
    assert usage_rows(db)[0].calls == 1


def test_cap_must_be_at_least_one() -> None:
    for bad in (0, -1):
        with pytest.raises(ValidationError):
            Settings(  # type: ignore[call-arg]
                DATABASE_URL="sqlite://",
                SECRET_KEY="k" * 40,
                ANALYSIS_DAILY_CAP_PER_USER=bad,
                _env_file=None,
            )
    assert Settings(  # type: ignore[call-arg]
        DATABASE_URL="sqlite://", SECRET_KEY="k" * 40, _env_file=None
    ).ANALYSIS_DAILY_CAP_PER_USER == 500


def test_deleting_the_user_cascades_to_usage(db: Session, user: User, cap: Any) -> None:
    cap(2)
    usage_service.try_consume(db, user.id)
    db.delete(user)
    db.commit()
    assert usage_rows(db) == []


# -------------------------------------------------- POST /responses/{id}/analyze
def test_analyze_endpoint_is_429_when_quota_is_exhausted(
    client: TestClient,
    db: Session,
    user: User,
    headers: dict[str, str],
    model: CountingClient,
    cap: Any,
) -> None:
    cap(1)
    f = text_form(db, user)
    a = make_response(db, f, {"text": "great"})
    b = make_response(db, f, {"text": "also great"})
    assert client.post(f"{API}/responses/{a.id}/analyze", headers=headers).status_code == 200
    r = client.post(f"{API}/responses/{b.id}/analyze", headers=headers)
    assert r.status_code == 429
    assert r.json() == {"error": {"code": "analysis_quota_exceeded", "message": QUOTA_MESSAGE}}
    assert model.calls == 1
    db.expire_all()
    assert db.get(Response, b.id).sentiment_label is None  # type: ignore[union-attr]


def test_rating_only_derivation_and_missing_key_consume_nothing(
    client: TestClient, db: Session, user: User, headers: dict[str, str], cap: Any
) -> None:
    cap(1)
    f = text_form(db, user)
    rating_only = make_response(db, f, {"rating": 5})
    text = make_response(db, f, {"text": "needs the model"})
    ok = client.post(f"{API}/responses/{rating_only.id}/analyze", headers=headers)
    assert ok.status_code == 200
    no_key = client.post(f"{API}/responses/{text.id}/analyze", headers=headers)
    assert no_key.status_code == 503
    assert usage_rows(db) == []


def test_failed_model_call_still_spends_the_unit(
    client: TestClient,
    db: Session,
    user: User,
    headers: dict[str, str],
    monkeypatch: pytest.MonkeyPatch,
    anthropic_key: None,
    cap: Any,
) -> None:
    import anthropic
    import httpx

    cap(1)
    err = anthropic.APIConnectionError(request=httpx.Request("POST", "https://x.test"))
    monkeypatch.setattr(svc, "get_client", lambda: CountingClient(err))
    f = text_form(db, user)
    resp = make_response(db, f, {"text": "hello"})
    url = f"{API}/responses/{resp.id}/analyze"
    assert client.post(url, headers=headers).status_code == 503
    assert client.post(url, headers=headers).status_code == 429


def test_quota_is_per_owner(
    client: TestClient,
    db: Session,
    user: User,
    other_user: User,
    headers: dict[str, str],
    other_headers: dict[str, str],
    model: CountingClient,
    cap: Any,
) -> None:
    cap(1)
    mine = make_response(db, text_form(db, user), {"text": "a"})
    theirs = make_response(db, text_form(db, other_user), {"text": "b"})
    assert client.post(f"{API}/responses/{mine.id}/analyze", headers=headers).status_code == 200
    r = client.post(f"{API}/responses/{theirs.id}/analyze", headers=other_headers)
    assert r.status_code == 200


# -------------------------------------------------------- public-submit background task
def test_background_task_leaves_response_unanalyzed_over_quota(
    db: Session,
    user: User,
    model: CountingClient,
    cap: Any,
    caplog: pytest.LogCaptureFixture,
) -> None:
    cap(1)
    f = text_form(db, user)
    first = make_response(db, f, {"text": "secret words one"})
    second = make_response(db, f, {"text": "secret words two"})
    caplog.set_level(logging.DEBUG)
    REAL_ANALYZE_TASK(first.id)
    REAL_ANALYZE_TASK(second.id)
    db.expire_all()
    assert db.get(Response, first.id).sentiment_label == SentimentLabel.positive  # type: ignore[union-attr]
    assert db.get(Response, second.id).analyzed_at is None  # type: ignore[union-attr]
    assert model.calls == 1
    warnings = [r for r in caplog.records if "quota exhausted" in r.getMessage()]
    assert len(warnings) == 1
    assert f"response_id={second.id}" in warnings[0].getMessage()
    assert "secret words" not in caplog.text


def test_rating_only_background_analysis_ignores_the_quota(
    db: Session, user: User, cap: Any
) -> None:
    cap(1)
    resp = make_response(db, text_form(db, user), {"rating": 1})
    REAL_ANALYZE_TASK(resp.id)
    db.expire_all()
    assert db.get(Response, resp.id).sentiment_label == SentimentLabel.negative  # type: ignore[union-attr]
    assert usage_rows(db) == []


def test_quota_exhausted_for_vanished_owner_is_refused(db: Session, user: User) -> None:
    plan = svc._Plan(feedback_block="<feedback>x</feedback>")
    out = svc._authorise_model_call(db, plan, None, 1)
    assert out.outcome is svc.Outcome.QUOTA_EXCEEDED


# ----------------------------------------------------------------- analyze-pending job
def test_analyze_pending_stops_early_when_quota_runs_out(
    client: TestClient,
    db: Session,
    user: User,
    headers: dict[str, str],
    model: CountingClient,
    cap: Any,
) -> None:
    cap(2)
    f = text_form(db, user)
    for _ in range(4):
        make_response(db, f, {"text": "hello"})
    r = client.post(f"{API}/forms/{f.id}/analyze-pending", headers=headers)
    assert r.status_code == 202 and r.json() == {"queued": 4, "remaining": 0}
    assert model.calls == 2
    db.expire_all()
    done = db.query(Response).filter(Response.form_id == f.id, Response.analyzed_at.isnot(None))
    assert done.count() == 2
    assert svc._running_forms == set()
    # the next click reports what is left (and would stop again until tomorrow)
    r = client.post(f"{API}/forms/{f.id}/analyze-pending", headers=headers)
    assert r.json() == {"queued": 2, "remaining": 0}
    assert model.calls == 2


def test_analyze_pending_rating_only_items_still_run_over_quota(
    client: TestClient, db: Session, user: User, headers: dict[str, str], cap: Any
) -> None:
    cap(1)
    f = text_form(db, user)
    for _ in range(3):
        make_response(db, f, {"rating": 4})
    assert client.post(f"{API}/forms/{f.id}/analyze-pending", headers=headers).status_code == 202
    db.expire_all()
    assert db.query(Response).filter(Response.sentiment_label.isnot(None)).count() == 3
    assert usage_rows(db) == []
