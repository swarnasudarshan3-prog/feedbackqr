"""Public form + submission, owner response listing / detail / delete."""

import json
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Answer, Form, FormStatus, Response, SentimentLabel, User
from app.services import response_service
from tests.conftest import ALL_TYPES, API, make_form, make_response, qid

PUBLIC = f"{API}/public/forms"


def submit(client: TestClient, form: Form, answers: list[dict[str, Any]], **extra: Any):  # type: ignore[no-untyped-def]
    return client.post(f"{PUBLIC}/{form.slug}/responses", json={"answers": answers, **extra})


def good(form: Form, **overrides: Any) -> list[dict[str, Any]]:
    values = {"rating": 4, "nps": 9, "choice": "Dine in", "text": "Great place"}
    values.update(overrides)
    return [{"question_id": qid(form, t), "value": v} for t, v in values.items() if v is not ...]


# ------------------------------------------------------------------------- GET public form
def test_public_form_published(client: TestClient, published_form: Form) -> None:
    r = client.get(f"{PUBLIC}/{published_form.slug}")
    assert r.status_code == 200
    body = r.json()
    assert set(body) == {"title", "description", "slug", "ai_analysis_enabled", "questions"}
    assert body["ai_analysis_enabled"] is True
    assert body["slug"] == published_form.slug
    assert [q["type"] for q in body["questions"]] == ["rating", "nps", "choice", "text"]
    assert body["questions"][2]["options"] == ["Dine in", "Takeaway"]
    assert "owner_id" not in json.dumps(body) and "id" in body["questions"][0]


def test_public_form_needs_no_auth_and_hides_nothing_extra(
    client: TestClient, published_form: Form
) -> None:
    assert (
        client.get(
            f"{PUBLIC}/{published_form.slug}", headers={"Authorization": "Bearer junk"}
        ).status_code
        == 200
    )


def test_public_form_draft_is_404(client: TestClient, form: Form) -> None:
    r = client.get(f"{PUBLIC}/{form.slug}")
    assert r.status_code == 404
    assert r.json()["error"]["code"] == "not_found"


def test_public_form_unknown_slug_404(client: TestClient) -> None:
    assert client.get(f"{PUBLIC}/does-not-exist").status_code == 404


def test_public_form_closed_is_410(client: TestClient, db: Session, user: User) -> None:
    closed = make_form(db, user, status=FormStatus.closed, questions=ALL_TYPES)
    r = client.get(f"{PUBLIC}/{closed.slug}")
    assert r.status_code == 410
    assert r.json()["error"]["code"] == "form_closed"


# ----------------------------------------------------------------------------- submit
def test_submit_success_stores_answers_and_schedules_task(
    client: TestClient, db: Session, published_form: Form, bg_calls: list[int]
) -> None:
    r = submit(client, published_form, good(published_form))
    assert r.status_code == 201
    body = r.json()
    assert body["message"] == "Thank you for your feedback"
    assert bg_calls == [body["id"]]
    stored = db.get(Response, body["id"])
    assert stored is not None and stored.form_id == published_form.id
    assert stored.sentiment_label is None and stored.analyzed_at is None
    values = {a.question_id: json.loads(a.value) for a in stored.answers}
    assert values == {
        qid(published_form, "rating"): 4,
        qid(published_form, "nps"): 9,
        qid(published_form, "choice"): "Dine in",
        qid(published_form, "text"): "Great place",
    }


def test_submit_only_required_answers(
    client: TestClient, published_form: Form, bg_calls: list[int]
) -> None:
    r = submit(client, published_form, [{"question_id": qid(published_form, "rating"), "value": 1}])
    assert r.status_code == 201
    assert len(bg_calls) == 1


def test_submit_boundary_values(client: TestClient, published_form: Form) -> None:
    for rating, nps in [(1, 0), (5, 10)]:
        r = submit(client, published_form, good(published_form, rating=rating, nps=nps))
        assert r.status_code == 201


def test_submit_text_is_stripped_and_blank_optional_is_dropped(
    client: TestClient, db: Session, published_form: Form
) -> None:
    r = submit(client, published_form, good(published_form, text="   padded   ", choice=""))
    assert r.status_code == 201
    stored = db.get(Response, r.json()["id"])
    assert stored is not None
    values = {a.question_id: json.loads(a.value) for a in stored.answers}
    assert values[qid(published_form, "text")] == "padded"
    assert qid(published_form, "choice") not in values


def test_submit_text_with_unicode_and_markup_is_stored_verbatim(
    client: TestClient, db: Session, published_form: Form
) -> None:
    text = '<script>alert(1)</script> ünï 😀 "quotes"'
    r = submit(client, published_form, good(published_form, text=text))
    assert r.status_code == 201
    answer = db.scalar(select(Answer).where(Answer.question_id == qid(published_form, "text")))
    assert answer is not None and json.loads(answer.value) == text


def test_submit_text_length_limit(client: TestClient, published_form: Form) -> None:
    assert submit(client, published_form, good(published_form, text="x" * 2000)).status_code == 201
    r = submit(client, published_form, good(published_form, text="x" * 2001))
    assert r.status_code == 422
    assert "at most 2000" in r.json()["error"]["message"]


@pytest.mark.parametrize(
    ("qtype", "value"),
    [
        ("rating", 0),
        ("rating", 6),
        ("rating", -1),
        ("rating", 3.5),
        ("rating", "4"),
        ("rating", True),
        ("rating", [4]),
        ("rating", 10**30),
        ("nps", -1),
        ("nps", 11),
        ("nps", 5.5),
        ("nps", "9"),
        ("nps", False),
        ("choice", "Drive thru"),
        ("choice", 1),
        ("choice", ["Dine in"]),
        ("choice", "dine in"),
        ("text", 5),
        ("text", ["a"]),
        ("text", {"a": 1}),
        ("text", True),
    ],
)
def test_submit_rejects_invalid_values(
    client: TestClient,
    db: Session,
    published_form: Form,
    bg_calls: list[int],
    qtype: str,
    value: Any,
) -> None:
    r = submit(client, published_form, good(published_form, **{qtype: value}))
    assert r.status_code == 422, r.text
    err = r.json()["error"]
    assert err["code"] == "validation_error"
    assert f"answers.{qid(published_form, qtype)}" in err["message"]
    assert db.scalars(select(Response)).all() == []
    assert bg_calls == []


def test_submit_error_message_never_echoes_customer_text(
    client: TestClient, published_form: Form
) -> None:
    secret = "my-secret-phone-555-0100"
    r = submit(client, published_form, good(published_form, choice=secret))
    assert r.status_code == 422
    assert secret not in r.text


@pytest.mark.parametrize("missing", [..., None, "", "   "])
def test_submit_required_question_must_be_answered(
    client: TestClient, published_form: Form, missing: Any
) -> None:
    r = submit(client, published_form, good(published_form, rating=missing))
    assert r.status_code == 422
    assert "required" in r.json()["error"]["message"]


def test_submit_empty_answers_fails_when_something_required(
    client: TestClient, published_form: Form
) -> None:
    assert submit(client, published_form, []).status_code == 422


def test_submit_empty_answers_ok_when_nothing_required(
    client: TestClient, db: Session, user: User
) -> None:
    f = make_form(
        db, user, status=FormStatus.published, questions=[{"type": "text", "label": "optional"}]
    )
    assert submit(client, f, []).status_code == 201


def test_submit_unknown_question_id(client: TestClient, published_form: Form) -> None:
    answers = [
        {"question_id": qid(published_form, "rating"), "value": 3},
        {"question_id": 424242, "value": 1},
    ]
    r = submit(client, published_form, answers)
    assert r.status_code == 422
    assert "unknown question" in r.json()["error"]["message"]


def test_submit_question_id_from_another_form_is_unknown(
    client: TestClient, db: Session, published_form: Form, other_user: User
) -> None:
    foreign = make_form(db, other_user, questions=[{"type": "text", "label": "x"}])
    r = submit(
        client,
        published_form,
        [
            {"question_id": qid(published_form, "rating"), "value": 3},
            {"question_id": foreign.questions[0].id, "value": "hi"},
        ],
    )
    assert r.status_code == 422


def test_submit_duplicate_question_id(client: TestClient, published_form: Form) -> None:
    rating = qid(published_form, "rating")
    r = submit(
        client,
        published_form,
        [{"question_id": rating, "value": 3}, {"question_id": rating, "value": 4}],
    )
    assert r.status_code == 422
    assert "duplicate" in r.json()["error"]["message"]


def test_submit_too_many_answers(client: TestClient, published_form: Form) -> None:
    answers = good(published_form) + [{"question_id": qid(published_form, "rating"), "value": 3}]
    r = submit(client, published_form, answers)
    assert r.status_code == 422


def test_submit_multiple_errors_reported_together(client: TestClient, published_form: Form) -> None:
    r = submit(
        client,
        published_form,
        [
            {"question_id": qid(published_form, "rating"), "value": 9},
            {"question_id": qid(published_form, "nps"), "value": 99},
        ],
    )
    msg = r.json()["error"]["message"]
    assert msg.count("answers.") == 2


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"answers": "x"},
        {"answers": [{"value": 1}]},
        {"answers": [{"question_id": "a", "value": 1}]},
        {"answers": [{"question_id": 1}] * 101},
    ],
)
def test_submit_malformed_body_422(
    client: TestClient, published_form: Form, body: dict[str, Any]
) -> None:
    r = client.post(f"{PUBLIC}/{published_form.slug}/responses", json=body)
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "validation_error"


def test_submit_to_draft_404_closed_410_unknown_404(
    client: TestClient, db: Session, user: User, form: Form
) -> None:
    assert submit(client, form, good(form)).status_code == 404
    closed = make_form(db, user, status=FormStatus.closed, questions=ALL_TYPES)
    assert submit(client, closed, good(closed)).status_code == 410
    r = client.post(f"{PUBLIC}/nope/responses", json={"answers": []})
    assert r.status_code == 404


def test_submit_honeypot_returns_201_but_stores_nothing(
    client: TestClient, db: Session, published_form: Form, bg_calls: list[int]
) -> None:
    r = submit(client, published_form, good(published_form), website="http://spam.example")
    assert r.status_code == 201
    assert r.json()["message"] == "Thank you for your feedback"
    assert db.scalars(select(Response)).all() == []
    assert bg_calls == []


def test_submit_blank_honeypot_is_a_real_submission(
    client: TestClient, db: Session, published_form: Form, bg_calls: list[int]
) -> None:
    assert submit(client, published_form, good(published_form), website="   ").status_code == 201
    assert submit(client, published_form, good(published_form), website="").status_code == 201
    assert len(db.scalars(select(Response)).all()) == 2
    assert len(bg_calls) == 2


def test_honeypot_hit_does_not_leak_validation_errors(
    client: TestClient, published_form: Form
) -> None:
    # an invalid payload with the honeypot filled is silently accepted (bots learn nothing)
    r = submit(client, published_form, [{"question_id": 1, "value": "bad"}], website="x")
    assert r.status_code == 201


def test_public_submit_rate_limited_10_per_minute(
    client: TestClient, published_form: Form, bg_calls: list[int]
) -> None:
    answers = good(published_form)
    for _ in range(10):
        assert submit(client, published_form, answers).status_code == 201
    r = submit(client, published_form, answers)
    assert r.status_code == 429
    assert r.json()["error"]["code"] == "rate_limited"
    assert len(bg_calls) == 10  # the blocked request did nothing


def test_honeypot_submissions_also_count_toward_rate_limit(
    client: TestClient, published_form: Form
) -> None:
    for _ in range(10):
        submit(client, published_form, [], website="bot")
    assert submit(client, published_form, [], website="bot").status_code == 429


# ----------------------------------------------------------------- owner: list responses
def seed(db: Session, f: Form) -> dict[str, Response]:
    now = datetime.now(UTC).replace(microsecond=0)
    return {
        "old": make_response(
            db,
            f,
            {"rating": 5, "text": "great"},
            now - timedelta(days=3),
            SentimentLabel.positive,
            0.9,
            ["service"],
        ),
        "mid": make_response(
            db, f, {"rating": 3}, now - timedelta(days=2), SentimentLabel.neutral, 0.0
        ),
        "new": make_response(
            db,
            f,
            {"rating": 1, "text": "bad"},
            now - timedelta(days=1),
            SentimentLabel.negative,
            -0.8,
            ["slow"],
        ),
        "raw": make_response(db, f, {"rating": 4}, now),
    }


def test_list_responses_newest_first_with_shape(
    client: TestClient, db: Session, published_form: Form, headers: dict[str, str]
) -> None:
    rows = seed(db, published_form)
    r = client.get(f"{API}/forms/{published_form.id}/responses", headers=headers)
    assert r.status_code == 200
    body = r.json()
    assert body["total"] == 4 and body["page"] == 1 and body["page_size"] == 20
    assert [i["id"] for i in body["items"]] == [rows[k].id for k in ("raw", "new", "mid", "old")]
    first = body["items"][0]
    assert first["sentiment"] is None and first["form_id"] == published_form.id
    assert first["answers"] == [
        {
            "question_id": qid(published_form, "rating"),
            "question_label": "How was it?",
            "question_type": "rating",
            "value": 4,
        }
    ]
    last = body["items"][3]
    assert last["sentiment"]["label"] == "positive" and last["sentiment"]["themes"] == ["service"]
    assert [a["question_type"] for a in last["answers"]] == ["rating", "text"]
    assert last["answers"][1]["value"] == "great"


def test_list_responses_pagination(
    client: TestClient, db: Session, published_form: Form, headers: dict[str, str]
) -> None:
    rows = seed(db, published_form)
    url = f"{API}/forms/{published_form.id}/responses"
    p1 = client.get(url, params={"page": 1, "page_size": 3}, headers=headers).json()
    p2 = client.get(url, params={"page": 2, "page_size": 3}, headers=headers).json()
    assert len(p1["items"]) == 3 and [i["id"] for i in p2["items"]] == [rows["old"].id]
    assert p1["total"] == p2["total"] == 4
    for bad in ({"page": 0}, {"page_size": 101}, {"page_size": 0}):
        assert client.get(url, params=bad, headers=headers).status_code == 422


@pytest.mark.parametrize(
    ("flt", "expected"),
    [("positive", ["old"]), ("neutral", ["mid"]), ("negative", ["new"]), ("unanalyzed", ["raw"])],
)
def test_list_responses_sentiment_filter(
    client: TestClient,
    db: Session,
    published_form: Form,
    headers: dict[str, str],
    flt: str,
    expected: list[str],
) -> None:
    rows = seed(db, published_form)
    r = client.get(
        f"{API}/forms/{published_form.id}/responses", params={"sentiment": flt}, headers=headers
    )
    assert r.status_code == 200
    assert [i["id"] for i in r.json()["items"]] == [rows[k].id for k in expected]
    assert r.json()["total"] == len(expected)


def test_list_responses_invalid_sentiment(
    client: TestClient, published_form: Form, headers: dict[str, str]
) -> None:
    r = client.get(
        f"{API}/forms/{published_form.id}/responses", params={"sentiment": "angry"}, headers=headers
    )
    assert r.status_code == 422


def test_list_responses_empty(
    client: TestClient, published_form: Form, headers: dict[str, str]
) -> None:
    body = client.get(f"{API}/forms/{published_form.id}/responses", headers=headers).json()
    assert body["items"] == [] and body["total"] == 0


def test_list_responses_isolation(
    client: TestClient,
    db: Session,
    published_form: Form,
    other_headers: dict[str, str],
    headers: dict[str, str],
) -> None:
    seed(db, published_form)
    assert (
        client.get(f"{API}/forms/{published_form.id}/responses", headers=other_headers).status_code
        == 404
    )
    assert client.get(f"{API}/forms/{published_form.id}/responses").status_code == 401
    assert client.get(f"{API}/forms/424242/responses", headers=headers).status_code == 404


# -------------------------------------------------------------- owner: get / delete one
def test_get_response(
    client: TestClient, db: Session, published_form: Form, headers: dict[str, str]
) -> None:
    rows = seed(db, published_form)
    r = client.get(f"{API}/responses/{rows['new'].id}", headers=headers)
    assert r.status_code == 200
    body = r.json()
    assert body["id"] == rows["new"].id
    assert body["sentiment"]["label"] == "negative" and body["sentiment"]["score"] == -0.8
    assert body["sentiment"]["summary"] == "summary"


def test_get_response_isolation(
    client: TestClient, db: Session, published_form: Form, other_headers: dict[str, str]
) -> None:
    rows = seed(db, published_form)
    url = f"{API}/responses/{rows['old'].id}"
    assert client.get(url, headers=other_headers).status_code == 404
    assert client.delete(url, headers=other_headers).status_code == 404
    assert client.get(url).status_code == 401
    db.expire_all()
    assert db.get(Response, rows["old"].id) is not None


def test_get_missing_response_404(client: TestClient, headers: dict[str, str]) -> None:
    r = client.get(f"{API}/responses/999999", headers=headers)
    assert r.status_code == 404
    assert r.json()["error"]["code"] == "not_found"


def test_delete_response_removes_answers(
    client: TestClient, db: Session, published_form: Form, headers: dict[str, str]
) -> None:
    rows = seed(db, published_form)
    r = client.delete(f"{API}/responses/{rows['old'].id}", headers=headers)
    assert r.status_code == 204 and r.content == b""
    db.expire_all()
    assert db.get(Response, rows["old"].id) is None
    assert db.scalars(select(Answer).where(Answer.response_id == rows["old"].id)).all() == []
    assert client.get(f"{API}/responses/{rows['old'].id}", headers=headers).status_code == 404
    count = client.get(f"{API}/forms/{published_form.id}", headers=headers).json()["response_count"]
    assert count == 3


# ------------------------------------------------------------ serializer edge cases
def test_to_response_out_tolerates_odd_stored_values(db: Session, published_form: Form) -> None:
    resp = make_response(db, published_form, {"rating": 3})
    # a legacy / hand-edited row holding plain (non JSON) text, and a sentiment row with NULL score
    db.add(Answer(response_id=resp.id, question_id=qid(published_form, "text"), value="not json {"))
    resp.sentiment_label = SentimentLabel.neutral
    resp.sentiment_score = None
    resp.themes = {"not": "a list"}
    db.commit()
    db.refresh(resp)
    out = response_service.to_response_out(resp)
    texts = [a.value for a in out.answers if a.question_type.value == "text"]
    assert texts == ["not json {"]
    assert out.sentiment is not None and out.sentiment.score == 0.0 and out.sentiment.themes == []


def test_clean_answer_choice_with_corrupt_options(published_form: Form) -> None:
    q = next(q for q in published_form.questions if q.type.value == "choice")
    q.options = None
    with pytest.raises(ValueError):
        response_service._clean_answer(q, "Dine in")
