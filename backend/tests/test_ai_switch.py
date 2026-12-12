"""Per-form AI analysis switch: schema, migration 0004, and no-model-call guarantees."""

import importlib.util
import io
import json
import logging
from pathlib import Path
from types import ModuleType, SimpleNamespace
from typing import Any

import pytest
import sqlalchemy as sa
from alembic.config import Config
from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from alembic import command
from app.models import Form, FormStatus, Response, SentimentLabel, User
from app.services import sentiment_service as svc
from tests.conftest import (
    API,
    REAL_ANALYZE_TASK,
    make_form,
    make_response,
)

BACKEND = Path(__file__).resolve().parent.parent
MIGRATION = BACKEND / "alembic" / "versions" / "0004_form_ai_analysis_enabled.py"
SECRET = "SUPER-PRIVATE-CUSTOMER-TEXT-xyzzy"
GOOD = {"label": "positive", "score": 0.8, "summary": "Loved it", "themes": ["food"]}


class SpyClient:
    def __init__(self) -> None:
        self.calls: list[dict[str, Any]] = []
        self.messages = SimpleNamespace(create=self._create)

    def _create(self, **kwargs: Any) -> Any:
        self.calls.append(kwargs)
        return SimpleNamespace(
            content=[SimpleNamespace(type="text", text=json.dumps(GOOD))], stop_reason="end_turn"
        )


@pytest.fixture
def spy(monkeypatch: pytest.MonkeyPatch, anthropic_key: None) -> SpyClient:
    client = SpyClient()
    monkeypatch.setattr(svc, "get_client", lambda: client)
    return client


def make_ai_form(db: Session, user: User, enabled: bool) -> Form:
    f = make_form(
        db,
        user,
        status=FormStatus.published,
        questions=[
            {"type": "rating", "label": "How was it?"},
            {"type": "nps", "label": "Recommend?"},
            {"type": "choice", "label": "Visit", "options": ["a", "b"]},
            {"type": "text", "label": "Comments"},
        ],
    )
    f.ai_analysis_enabled = enabled
    db.commit()
    return f


def usage_calls(db: Session, user: User) -> int:
    db.expire_all()
    row = db.execute(sa.text("SELECT COALESCE(SUM(calls), 0) FROM analysis_usage")).scalar()
    return int(row or 0)


# ------------------------------------------------------------------ schema / API
def test_create_defaults_to_enabled_and_toggle_via_put(
    client: TestClient, headers: dict[str, str]
) -> None:
    r = client.post(f"{API}/forms", json={"title": "T", "questions": []}, headers=headers)
    assert r.status_code == 201 and r.json()["ai_analysis_enabled"] is True
    fid = r.json()["id"]
    r = client.put(
        f"{API}/forms/{fid}",
        json={"title": "T", "questions": [], "ai_analysis_enabled": False},
        headers=headers,
    )
    assert r.status_code == 200 and r.json()["ai_analysis_enabled"] is False
    assert client.get(f"{API}/forms/{fid}", headers=headers).json()["ai_analysis_enabled"] is False
    # Omitting the field on PUT keeps the stored value.
    r = client.put(f"{API}/forms/{fid}", json={"title": "T2", "questions": []}, headers=headers)
    assert r.json()["ai_analysis_enabled"] is False
    r = client.put(
        f"{API}/forms/{fid}",
        json={"title": "T2", "questions": [], "ai_analysis_enabled": True},
        headers=headers,
    )
    assert r.json()["ai_analysis_enabled"] is True
    listed = client.get(f"{API}/forms", headers=headers).json()["items"]
    assert listed[0]["ai_analysis_enabled"] is True


def test_create_can_start_disabled(client: TestClient, headers: dict[str, str]) -> None:
    r = client.post(
        f"{API}/forms",
        json={"title": "T", "questions": [], "ai_analysis_enabled": False},
        headers=headers,
    )
    assert r.status_code == 201 and r.json()["ai_analysis_enabled"] is False


@pytest.mark.parametrize("bad", ["false", "true", 0, 1, "no"])
def test_strict_bool_rejects_non_bool(
    client: TestClient, headers: dict[str, str], bad: Any
) -> None:
    r = client.post(
        f"{API}/forms", json={"title": "T", "ai_analysis_enabled": bad}, headers=headers
    )
    assert r.status_code == 422
    fid = client.post(f"{API}/forms", json={"title": "T"}, headers=headers).json()["id"]
    r = client.put(
        f"{API}/forms/{fid}", json={"title": "T", "ai_analysis_enabled": bad}, headers=headers
    )
    assert r.status_code == 422


def test_put_keeps_existing_rules_with_flag(
    client: TestClient, db: Session, user: User, headers: dict[str, str]
) -> None:
    f = make_ai_form(db, user, True)
    r = client.put(
        f"{API}/forms/{f.id}",
        json={"title": "x", "questions": [], "ai_analysis_enabled": False},
        headers=headers,
    )
    assert r.status_code == 409 and r.json()["error"]["code"] == "form_needs_questions"


def test_status_patch_unchanged_and_keeps_flag(
    client: TestClient, db: Session, user: User, headers: dict[str, str]
) -> None:
    f = make_ai_form(db, user, False)
    r = client.patch(f"{API}/forms/{f.id}/status", json={"status": "closed"}, headers=headers)
    assert r.status_code == 200 and r.json()["ai_analysis_enabled"] is False


@pytest.mark.parametrize("enabled", [True, False])
def test_public_payload_exposes_flag(
    client: TestClient, db: Session, user: User, enabled: bool
) -> None:
    f = make_ai_form(db, user, enabled)
    r = client.get(f"{API}/public/forms/{f.slug}")
    assert r.status_code == 200 and r.json()["ai_analysis_enabled"] is enabled


# --------------------------------------------------------------------- migration
def _config() -> Config:
    cfg = Config()
    cfg.set_main_option("script_location", str(BACKEND / "alembic"))
    return cfg


def _load() -> ModuleType:
    spec = importlib.util.spec_from_file_location("migration_0004", MIGRATION)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_revision_chain() -> None:
    script = ScriptDirectory.from_config(_config())
    rev = script.get_revision("0004")
    assert rev is not None and rev.down_revision == "0003"
    # 0004 stays in the linear chain; later migrations (0005 password_reset_tokens) extend it.
    assert script.get_heads() == ["0005"]
    head = script.get_revision("0005")
    assert head is not None and head.down_revision == "0004"


def test_offline_sql_both_directions() -> None:
    up = _config()
    up.output_buffer = io.StringIO()
    command.upgrade(up, "0003:0004", sql=True)
    sql = up.output_buffer.getvalue()
    # Offline mode renders with the default (SQLite) dialect: `true` shows up as 1.
    assert "ALTER TABLE forms ADD COLUMN ai_analysis_enabled BOOLEAN DEFAULT" in sql
    assert "NOT NULL" in sql
    down = _config()
    down.output_buffer = io.StringIO()
    command.downgrade(down, "0004:0003", sql=True)
    assert "ALTER TABLE forms DROP COLUMN ai_analysis_enabled" in down.output_buffer.getvalue()


def test_upgrade_backfills_existing_rows_then_downgrade_on_sqlite() -> None:
    migration = _load()
    engine = sa.create_engine("sqlite+pysqlite://")
    with engine.begin() as conn:
        conn.execute(sa.text("CREATE TABLE forms (id INTEGER PRIMARY KEY, title VARCHAR(200))"))
        conn.execute(sa.text("INSERT INTO forms (id, title) VALUES (1, 'old form')"))
        with Operations.context(MigrationContext.configure(conn)):
            migration.upgrade()
        cols = {c["name"]: c for c in sa.inspect(conn).get_columns("forms")}
        assert not cols["ai_analysis_enabled"]["nullable"]
        value = conn.execute(sa.text("SELECT ai_analysis_enabled FROM forms WHERE id=1")).scalar()
        assert bool(value) is True  # rows created before the column keep working (enabled)
        with Operations.context(MigrationContext.configure(conn)):
            migration.downgrade()
        remaining = {c["name"] for c in sa.inspect(conn).get_columns("forms")}
        assert "ai_analysis_enabled" not in remaining
    engine.dispose()


# ----------------------------------------------------------- behaviour when disabled
def test_submit_stores_response_but_task_never_calls_model(
    client: TestClient,
    db: Session,
    user: User,
    spy: SpyClient,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    f = make_ai_form(db, user, False)
    text_q = next(q.id for q in f.questions if q.type.value == "text")
    r = client.post(
        f"{API}/public/forms/{f.slug}/responses",
        json={"answers": [{"question_id": text_q, "value": SECRET}]},
    )
    assert r.status_code == 201
    rid = r.json()["id"]
    assert db.get(Response, rid) is not None
    caplog.set_level(logging.DEBUG)
    REAL_ANALYZE_TASK(rid)  # what the background task runs
    assert spy.calls == []
    db.expire_all()
    stored = db.get(Response, rid)
    assert stored is not None and stored.sentiment_label is None and stored.analyzed_at is None
    assert SECRET not in caplog.text
    assert usage_calls(db, user) == 0


def test_background_task_still_calls_model_when_enabled(
    db: Session, user: User, spy: SpyClient
) -> None:
    f = make_ai_form(db, user, True)
    resp = make_response(db, f, {"text": "great"})
    REAL_ANALYZE_TASK(resp.id)
    assert len(spy.calls) == 1


def test_toggle_off_before_task_runs_takes_effect(db: Session, user: User, spy: SpyClient) -> None:
    f = make_ai_form(db, user, True)
    resp = make_response(db, f, {"text": "great"})
    f.ai_analysis_enabled = False
    db.commit()
    REAL_ANALYZE_TASK(resp.id)
    assert spy.calls == []


def test_background_task_rating_only_still_derived_when_disabled(
    db: Session, user: User, spy: SpyClient
) -> None:
    f = make_ai_form(db, user, False)
    resp = make_response(db, f, {"rating": 5})
    REAL_ANALYZE_TASK(resp.id)
    db.expire_all()
    stored = db.get(Response, resp.id)
    assert stored is not None and stored.sentiment_label == SentimentLabel.positive
    assert spy.calls == []


def test_analyze_text_on_disabled_form_is_409_no_quota(
    client: TestClient,
    db: Session,
    user: User,
    headers: dict[str, str],
    spy: SpyClient,
    caplog: pytest.LogCaptureFixture,
) -> None:
    f = make_ai_form(db, user, False)
    resp = make_response(db, f, {"rating": 5, "text": SECRET})
    caplog.set_level(logging.DEBUG)
    r = client.post(f"{API}/responses/{resp.id}/analyze", headers=headers)
    assert r.status_code == 409
    assert r.json() == {
        "error": {
            "code": "ai_analysis_disabled",
            "message": "AI analysis is turned off for this form.",
        }
    }
    assert spy.calls == []
    assert usage_calls(db, user) == 0
    assert SECRET not in caplog.text
    # Re-enable: the same response is analysable again.
    f.ai_analysis_enabled = True
    db.commit()
    assert client.post(f"{API}/responses/{resp.id}/analyze", headers=headers).status_code == 200
    assert len(spy.calls) == 1


@pytest.mark.parametrize("answers", [{"rating": 2}, {"nps": 9}, {"rating": 4, "nps": 10}])
def test_analyze_rating_nps_only_on_disabled_form_is_200(
    client: TestClient,
    db: Session,
    user: User,
    headers: dict[str, str],
    spy: SpyClient,
    answers: dict[str, Any],
) -> None:
    f = make_ai_form(db, user, False)
    resp = make_response(db, f, answers)
    r = client.post(f"{API}/responses/{resp.id}/analyze", headers=headers)
    assert r.status_code == 200 and r.json()["sentiment"] is not None
    assert spy.calls == [] and usage_calls(db, user) == 0


def test_analyze_pending_excludes_text_on_disabled_form(
    client: TestClient,
    db: Session,
    user: User,
    headers: dict[str, str],
    spy: SpyClient,
    caplog: pytest.LogCaptureFixture,
) -> None:
    f = make_ai_form(db, user, False)
    url = f"{API}/forms/{f.id}/analyze-pending"
    text_resp = make_response(db, f, {"text": SECRET})
    mixed = make_response(db, f, {"rating": 5, "text": SECRET})
    rating_only = make_response(db, f, {"rating": 1})
    caplog.set_level(logging.DEBUG)
    # No API key configured and text present: must NOT be 503 on a disabled form.
    r = client.post(url, headers=headers)
    assert r.status_code == 202 and r.json() == {"queued": 1, "remaining": 0}
    db.expire_all()
    assert db.get(Response, rating_only.id).sentiment_label == SentimentLabel.negative  # type: ignore[union-attr]
    for rid in (text_resp.id, mixed.id):
        assert db.get(Response, rid).analyzed_at is None  # type: ignore[union-attr]
    assert spy.calls == [] and usage_calls(db, user) == 0
    # Nothing analysable left.
    r = client.post(url, headers=headers)
    assert r.status_code == 202 and r.json() == {"queued": 0, "remaining": 0}
    assert SECRET not in caplog.text


def test_analyze_pending_text_only_disabled_without_key_is_empty_202(
    client: TestClient, db: Session, user: User, headers: dict[str, str]
) -> None:
    f = make_ai_form(db, user, False)
    make_response(db, f, {"text": "hello"})
    r = client.post(f"{API}/forms/{f.id}/analyze-pending", headers=headers)
    assert r.status_code == 202 and r.json() == {"queued": 0, "remaining": 0}


def test_reenabling_makes_text_responses_queue_again(
    client: TestClient, db: Session, user: User, headers: dict[str, str], spy: SpyClient
) -> None:
    f = make_ai_form(db, user, False)
    make_response(db, f, {"text": "hello"})
    make_response(db, f, {"rating": 3, "text": "fine"})
    url = f"{API}/forms/{f.id}/analyze-pending"
    assert client.post(url, headers=headers).json() == {"queued": 0, "remaining": 0}
    f.ai_analysis_enabled = True
    db.commit()
    r = client.post(url, headers=headers)
    assert r.status_code == 202 and r.json() == {"queued": 2, "remaining": 0}
    assert len(spy.calls) == 2


def test_disabling_keeps_existing_results(
    client: TestClient, db: Session, user: User, headers: dict[str, str]
) -> None:
    f = make_ai_form(db, user, True)
    resp = make_response(db, f, {"text": "x"}, sentiment=SentimentLabel.positive, score=0.9)
    r = client.put(
        f"{API}/forms/{f.id}",
        json={
            "title": "Customer survey",
            "ai_analysis_enabled": False,
            "questions": [
                {"id": q.id, "type": q.type.value, "label": q.label, "options": q.options}
                for q in f.questions
            ],
        },
        headers=headers,
    )
    assert r.status_code == 200
    got = client.get(f"{API}/responses/{resp.id}", headers=headers).json()
    assert got["sentiment"]["label"] == "positive"


def test_batch_task_skips_rows_toggled_off_mid_run(
    db: Session, user: User, spy: SpyClient
) -> None:
    f = make_ai_form(db, user, False)
    a = make_response(db, f, {"text": "a"})
    b = make_response(db, f, {"rating": 5})
    assert svc._claim_form(f.id)
    svc.analyze_pending_task(f.id, [a.id, b.id], user.id)
    db.expire_all()
    assert db.get(Response, a.id).analyzed_at is None  # type: ignore[union-attr]
    assert db.get(Response, b.id).sentiment_label == SentimentLabel.positive  # type: ignore[union-attr]
    assert spy.calls == []
