"""Remaining branches: DB session dependency, race conditions, odd stored data, log hygiene."""

import json
import logging

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app import database
from app.auth.oauth import GoogleProfile
from app.exceptions import ConflictError
from app.models import FormStatus, User
from app.schemas.auth import RegisterRequest
from app.services import analytics_service, auth_service
from app.services import sentiment_service as svc
from tests.conftest import API, TestSession, make_form, make_response, make_user
from tests.test_sentiment import FakeClient, api_error, svc_load, text_form


def test_get_db_yields_and_closes_session(monkeypatch: pytest.MonkeyPatch) -> None:
    closed: list[bool] = []

    class Spy(Session):
        def close(self) -> None:
            closed.append(True)
            super().close()

    monkeypatch.setattr(database, "SessionLocal", lambda: Spy(bind=TestSession.kw["bind"]))
    gen = database.get_db()
    session = next(gen)
    assert isinstance(session, Session) and not closed
    with pytest.raises(StopIteration):
        next(gen)
    assert closed == [True]


def test_get_db_closes_on_error(monkeypatch: pytest.MonkeyPatch) -> None:
    closed: list[bool] = []

    class Spy(Session):
        def close(self) -> None:
            closed.append(True)
            super().close()

    monkeypatch.setattr(database, "SessionLocal", lambda: Spy(bind=TestSession.kw["bind"]))
    gen = database.get_db()
    next(gen)
    with pytest.raises(RuntimeError):
        gen.throw(RuntimeError("handler failed"))
    assert closed == [True]


def test_register_unique_violation_race_is_a_409(
    db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    make_user(db, "race@example.com")
    monkeypatch.setattr(auth_service, "get_user_by_email", lambda db_, email: None)  # lost the race
    with pytest.raises(ConflictError) as exc:
        auth_service.register_user(db, "race@example.com", "longenough-passphrase", None)
    assert exc.value.code == "email_exists"
    assert db.query(User).count() == 1  # session is usable after the rollback


def test_google_login_unique_violation_race_is_a_409(
    db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    make_user(db, "g@example.com")
    real = auth_service.get_user_by_email
    calls = {"n": 0}

    def hide_once(db_: Session, email: str) -> User | None:
        calls["n"] += 1
        return None if calls["n"] == 1 else real(db_, email)

    monkeypatch.setattr(auth_service, "get_user_by_email", hide_once)
    profile = GoogleProfile("gid", "g@example.com", True, None, None)
    with pytest.raises(ConflictError):
        auth_service.google_login(db, profile)


def test_register_request_clean_name_direct() -> None:
    assert (
        RegisterRequest(
            email="a@example.com", password="longenough-passphrase", full_name=None
        ).full_name
        is None
    )


def test_collect_tolerates_non_json_answer_values(db: Session, user: User) -> None:
    from app.models import Answer

    f = text_form(db, user)
    resp = make_response(db, f, {})
    q = next(q for q in f.questions if q.type.value == "text")
    db.add(Answer(response_id=resp.id, question_id=q.id, value="raw text, not json"))
    db.commit()
    inputs = svc._collect(svc_load(db, resp))
    assert inputs.texts == [("Comments", "raw text, not json")]


def test_label_key_accepts_plain_strings() -> None:
    assert analytics_service._label_key("neutral") == "neutral"


def test_analytics_label_as_string_in_overview(
    client: TestClient, db: Session, user: User, headers: dict[str, str]
) -> None:
    f = make_form(db, user, status=FormStatus.published, questions=[{"type": "rating"}])
    make_response(db, f, {"rating": 5})
    assert (
        client.get(f"{API}/analytics/overview", headers=headers).json()["sentiment"]["unanalyzed"]
        == 1
    )


# ------------------------------------------------------------------- log hygiene / privacy
SECRET = "my-private-address-12-Elm-Street"


def test_customer_text_never_reaches_logs(
    db: Session,
    user: User,
    monkeypatch: pytest.MonkeyPatch,
    anthropic_key: None,
    caplog: pytest.LogCaptureFixture,
) -> None:
    f = text_form(db, user)
    resp = make_response(db, f, {"text": SECRET, "rating": 2})
    caplog.set_level(logging.DEBUG)
    for replies in (
        ["garbage"],
        [api_error()],
        [json.dumps({"label": "negative", "score": -0.5, "summary": "Unhappy", "themes": ["x"]})],
    ):
        monkeypatch.setattr(svc, "get_client", lambda r=replies: FakeClient(r))
        svc.analyze_response(db, svc_load(db, resp))
    assert SECRET not in caplog.text


def test_submit_does_not_log_customer_text(
    client: TestClient, db: Session, user: User, caplog: pytest.LogCaptureFixture
) -> None:
    f = make_form(
        db,
        user,
        status=FormStatus.published,
        questions=[{"type": "text", "label": "Comments", "required": True}],
    )
    caplog.set_level(logging.DEBUG)
    r = client.post(
        f"{API}/public/forms/{f.slug}/responses",
        json={"answers": [{"question_id": f.questions[0].id, "value": SECRET}]},
    )
    assert r.status_code == 201
    bad = client.post(
        f"{API}/public/forms/{f.slug}/responses",
        json={"answers": [{"question_id": f.questions[0].id, "value": 5}]},
    )
    assert bad.status_code == 422
    assert SECRET not in caplog.text and SECRET not in bad.text


def test_text_numeric_looking_answers_stay_strings(
    client: TestClient, db: Session, user: User, headers: dict[str, str]
) -> None:
    f = make_form(
        db,
        user,
        status=FormStatus.published,
        questions=[
            {"type": "text", "label": "Comments"},
            {"type": "choice", "label": "Pick", "options": ["1", "2"]},
        ],
    )
    r = client.post(
        f"{API}/public/forms/{f.slug}/responses",
        json={
            "answers": [
                {"question_id": f.questions[0].id, "value": "123"},
                {"question_id": f.questions[1].id, "value": "2"},
            ]
        },
    )
    rid = r.json()["id"]
    out = client.get(f"{API}/responses/{rid}", headers=headers).json()
    assert [a["value"] for a in out["answers"]] == ["123", "2"]
