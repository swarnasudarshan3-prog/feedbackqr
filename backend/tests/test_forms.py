"""Forms CRUD, pagination, status rules, PUT rules, isolation."""

from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Form, FormStatus, Question, User
from app.services import form_service
from tests.conftest import (
    ALL_TYPES,
    API,
    make_form,
    make_response,
    qid,
)

FORMS = f"{API}/forms"


def payload(**overrides: Any) -> dict[str, Any]:
    body: dict[str, Any] = {
        "title": "Cafe feedback",
        "description": "Tell us",
        "questions": [
            {"type": "rating", "label": "Rate us", "required": True},
            {"type": "choice", "label": "Pick", "required": False, "options": ["A", "B"]},
            {"type": "text", "label": "Comments"},
            {"type": "nps", "label": "Recommend?"},
        ],
    }
    body.update(overrides)
    return body


# ----------------------------------------------------------------------------- auth
@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("get", FORMS),
        ("post", FORMS),
        ("get", f"{FORMS}/1"),
        ("put", f"{FORMS}/1"),
        ("delete", f"{FORMS}/1"),
        ("patch", f"{FORMS}/1/status"),
        ("get", f"{FORMS}/1/qr"),
    ],
)
def test_every_forms_route_requires_auth(client: TestClient, method: str, path: str) -> None:
    r = client.request(method, path, json={})
    assert r.status_code == 401
    assert r.json()["error"]["code"] == "unauthorized"


# ----------------------------------------------------------------------------- create
def test_create_form(client: TestClient, headers: dict[str, str]) -> None:
    r = client.post(FORMS, json=payload(), headers=headers)
    assert r.status_code == 201
    body = r.json()
    assert body["status"] == "draft"
    assert body["response_count"] == 0
    assert body["slug"].startswith("cafe-feedback-")
    assert len(body["slug"].rsplit("-", 1)[1]) == 8
    assert body["updated_at"] is None or isinstance(body["updated_at"], str)
    assert [q["position"] for q in body["questions"]] == [0, 1, 2, 3]
    assert [q["type"] for q in body["questions"]] == ["rating", "choice", "text", "nps"]
    assert body["questions"][0]["required"] is True
    assert body["questions"][1]["options"] == ["A", "B"]
    assert body["questions"][2]["options"] is None


def test_create_form_without_questions_is_allowed(
    client: TestClient, headers: dict[str, str]
) -> None:
    r = client.post(FORMS, json={"title": "Empty"}, headers=headers)
    assert r.status_code == 201
    assert r.json()["questions"] == []


def test_create_form_trims_and_ignores_unknown_fields(
    client: TestClient, headers: dict[str, str]
) -> None:
    r = client.post(
        FORMS,
        json={
            "title": "  Spaced  ",
            "description": "  ",
            "status": "published",
            "owner_id": 99,
            "questions": [{"type": "text", "label": "  Hi  ", "bogus": 1}],
        },
        headers=headers,
    )
    assert r.status_code == 201
    body = r.json()
    assert body["title"] == "Spaced"
    assert body["description"] is None
    assert body["status"] == "draft"
    assert body["questions"][0]["label"] == "Hi"


def test_slugs_are_unique_for_same_title(client: TestClient, headers: dict[str, str]) -> None:
    slugs = {
        client.post(FORMS, json={"title": "Same"}, headers=headers).json()["slug"] for _ in range(5)
    }
    assert len(slugs) == 5


def test_slug_for_non_ascii_or_symbol_title(client: TestClient, headers: dict[str, str]) -> None:
    slug = client.post(FORMS, json={"title": "Café !!! Ünïcode"}, headers=headers).json()["slug"]
    assert slug.startswith("cafe-unicode-")
    slug = client.post(FORMS, json={"title": "!!!"}, headers=headers).json()["slug"]
    assert slug.startswith("form-")


@pytest.mark.parametrize(
    "bad",
    [
        {"title": ""},
        {"title": "   "},
        {"title": "x" * 201},
        {},
        {"title": "T", "description": "d" * 2001},
        {"title": "T", "questions": [{"type": "nope", "label": "x"}]},
        {"title": "T", "questions": [{"type": "text", "label": ""}]},
        {"title": "T", "questions": [{"type": "text", "label": "x" * 301}]},
        {"title": "T", "questions": [{"type": "text", "label": "   "}]},
        {"title": "T", "questions": [{"type": "choice", "label": "x"}]},
        {"title": "T", "questions": [{"type": "choice", "label": "x", "options": ["only"]}]},
        {"title": "T", "questions": [{"type": "choice", "label": "x", "options": ["a", "a"]}]},
        {"title": "T", "questions": [{"type": "choice", "label": "x", "options": ["a", " "]}]},
        {
            "title": "T",
            "questions": [{"type": "choice", "label": "x", "options": ["a", "b" * 201]}],
        },
        {
            "title": "T",
            "questions": [{"type": "choice", "label": "x", "options": [str(i) for i in range(21)]}],
        },
        {"title": "T", "questions": [{"type": "text", "label": "x", "options": ["a", "b"]}]},
        {"title": "T", "questions": [{"type": "text", "label": "x", "required": "yes"}]},
        {"title": "T", "questions": [{"type": "text", "label": "x"}] * 51},
        {
            "title": "T",
            "questions": [
                {"id": 1, "type": "text", "label": "a"},
                {"id": 1, "type": "text", "label": "b"},
            ],
        },
        {"title": 5},
    ],
)
def test_create_form_validation_errors(
    client: TestClient, headers: dict[str, str], bad: dict[str, Any]
) -> None:
    r = client.post(FORMS, json=bad, headers=headers)
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "validation_error"


def test_empty_options_list_on_non_choice_is_normalised(
    client: TestClient, headers: dict[str, str]
) -> None:
    r = client.post(
        FORMS,
        json={"title": "T", "questions": [{"type": "text", "label": "x", "options": []}]},
        headers=headers,
    )
    assert r.status_code == 201
    assert r.json()["questions"][0]["options"] is None


def test_choice_options_are_trimmed(client: TestClient, headers: dict[str, str]) -> None:
    r = client.post(
        FORMS,
        json={
            "title": "T",
            "questions": [{"type": "choice", "label": "x", "options": [" a ", "b"]}],
        },
        headers=headers,
    )
    assert r.json()["questions"][0]["options"] == ["a", "b"]


# ------------------------------------------------------------------------ list / pagination
def test_list_forms_newest_first_with_pagination(
    client: TestClient, db: Session, user: User, headers: dict[str, str]
) -> None:
    forms = [make_form(db, user, title=f"Form {i}") for i in range(5)]
    r = client.get(FORMS, params={"page": 1, "page_size": 2}, headers=headers)
    assert r.status_code == 200
    body = r.json()
    assert (body["total"], body["page"], body["page_size"]) == (5, 1, 2)
    assert [f["id"] for f in body["items"]] == [forms[4].id, forms[3].id]
    page3 = client.get(FORMS, params={"page": 3, "page_size": 2}, headers=headers).json()
    assert [f["id"] for f in page3["items"]] == [forms[0].id]
    beyond = client.get(FORMS, params={"page": 9, "page_size": 2}, headers=headers).json()
    assert beyond["items"] == [] and beyond["total"] == 5


def test_list_defaults(
    client: TestClient, db: Session, user: User, headers: dict[str, str]
) -> None:
    make_form(db, user)
    body = client.get(FORMS, headers=headers).json()
    assert (body["page"], body["page_size"]) == (1, 20)


@pytest.mark.parametrize(
    "params", [{"page": 0}, {"page_size": 0}, {"page_size": 101}, {"status": "x"}]
)
def test_list_invalid_params(
    client: TestClient, headers: dict[str, str], params: dict[str, Any]
) -> None:
    assert client.get(FORMS, params=params, headers=headers).status_code == 422


def test_list_status_filter(
    client: TestClient, db: Session, user: User, headers: dict[str, str]
) -> None:
    make_form(db, user, title="d")
    make_form(db, user, title="p", status=FormStatus.published, questions=ALL_TYPES)
    make_form(db, user, title="c", status=FormStatus.closed)
    for status in ("draft", "published", "closed"):
        body = client.get(FORMS, params={"status": status}, headers=headers).json()
        assert body["total"] == 1
        assert body["items"][0]["status"] == status


def test_list_only_returns_own_forms_with_counts(
    client: TestClient, db: Session, user: User, other_user: User, headers: dict[str, str]
) -> None:
    mine = make_form(db, user, questions=ALL_TYPES)
    make_form(db, other_user, title="theirs")
    make_response(db, mine, {"rating": 4})
    make_response(db, mine, {"rating": 5})
    body = client.get(FORMS, headers=headers).json()
    assert body["total"] == 1
    assert body["items"][0]["response_count"] == 2
    assert len(body["items"][0]["questions"]) == 4


# ------------------------------------------------------------------------------ get / delete
def test_get_form(client: TestClient, form: Form, headers: dict[str, str]) -> None:
    r = client.get(f"{FORMS}/{form.id}", headers=headers)
    assert r.status_code == 200
    assert r.json()["id"] == form.id
    assert len(r.json()["questions"]) == 4


def test_get_missing_form_404(client: TestClient, headers: dict[str, str]) -> None:
    r = client.get(f"{FORMS}/99999", headers=headers)
    assert r.status_code == 404
    assert r.json()["error"]["code"] == "not_found"


def test_delete_form_cascades(
    client: TestClient, db: Session, form: Form, headers: dict[str, str]
) -> None:
    make_response(db, form, {"rating": 3})
    r = client.delete(f"{FORMS}/{form.id}", headers=headers)
    assert r.status_code == 204 and r.content == b""
    db.expire_all()
    assert db.scalar(select(Form).where(Form.id == form.id)) is None
    assert db.scalars(select(Question)).all() == []
    assert client.get(f"{FORMS}/{form.id}", headers=headers).status_code == 404


# ---------------------------------------------------------------------- owner isolation
@pytest.mark.parametrize(
    ("method", "suffix", "body"),
    [
        ("get", "", None),
        ("put", "", payload()),
        ("delete", "", None),
        ("patch", "/status", {"status": "closed"}),
        ("get", "/qr", None),
        ("get", "/responses", None),
        ("get", "/analytics", None),
        ("post", "/analyze-pending", None),
    ],
)
def test_other_users_form_is_404_not_403(
    client: TestClient,
    form: Form,
    other_headers: dict[str, str],
    method: str,
    suffix: str,
    body: Any,
) -> None:
    r = client.request(method, f"{FORMS}/{form.id}{suffix}", json=body, headers=other_headers)
    assert r.status_code == 404
    assert r.json()["error"]["code"] == "not_found"


def test_isolation_does_not_modify_victims_form(
    client: TestClient, db: Session, form: Form, other_headers: dict[str, str]
) -> None:
    client.delete(f"{FORMS}/{form.id}", headers=other_headers)
    client.patch(f"{FORMS}/{form.id}/status", json={"status": "published"}, headers=other_headers)
    db.expire_all()
    fresh = db.get(Form, form.id)
    assert fresh is not None and fresh.status == FormStatus.draft


# ---------------------------------------------------------------------------- status
def test_publish_requires_a_question(
    client: TestClient, db: Session, user: User, headers: dict[str, str]
) -> None:
    empty = make_form(db, user, title="empty")
    r = client.patch(f"{FORMS}/{empty.id}/status", json={"status": "published"}, headers=headers)
    assert r.status_code == 409
    assert r.json()["error"]["code"] == "form_has_no_questions"
    assert client.get(f"{FORMS}/{empty.id}", headers=headers).json()["status"] == "draft"


def test_draft_can_be_closed_without_questions(
    client: TestClient, db: Session, user: User, headers: dict[str, str]
) -> None:
    empty = make_form(db, user, title="empty")
    r = client.patch(f"{FORMS}/{empty.id}/status", json={"status": "closed"}, headers=headers)
    assert r.status_code == 200 and r.json()["status"] == "closed"


def test_status_transitions(client: TestClient, form: Form, headers: dict[str, str]) -> None:
    url = f"{FORMS}/{form.id}/status"
    for target in ("published", "closed", "published", "draft", "published"):
        r = client.patch(url, json={"status": target}, headers=headers)
        assert r.status_code == 200
        assert r.json()["status"] == target
    assert r.json()["updated_at"] is not None


def test_status_invalid_value(client: TestClient, form: Form, headers: dict[str, str]) -> None:
    assert (
        client.patch(
            f"{FORMS}/{form.id}/status", json={"status": "archived"}, headers=headers
        ).status_code
        == 422
    )
    assert client.patch(f"{FORMS}/{form.id}/status", json={}, headers=headers).status_code == 422


# ------------------------------------------------------------------------------ PUT
def test_put_replaces_matches_by_id_and_creates_new(
    client: TestClient, form: Form, headers: dict[str, str]
) -> None:
    keep = qid(form, "rating")
    body = {
        "title": "Renamed",
        "description": None,
        "questions": [
            {"type": "text", "label": "Brand new"},
            {"id": keep, "type": "rating", "label": "Rate again", "required": False},
        ],
    }
    r = client.put(f"{FORMS}/{form.id}", json=body, headers=headers)
    assert r.status_code == 200
    out = r.json()
    assert out["title"] == "Renamed" and out["description"] is None
    assert out["updated_at"] is not None
    assert [q["label"] for q in out["questions"]] == ["Brand new", "Rate again"]
    assert [q["position"] for q in out["questions"]] == [0, 1]
    assert out["questions"][1]["id"] == keep  # same row, re-ordered
    assert out["questions"][0]["id"] != keep
    assert out["slug"] == form.slug and out["status"] == "draft"


def test_put_deletes_omitted_questions_when_no_responses(
    client: TestClient, form: Form, headers: dict[str, str]
) -> None:
    keep = qid(form, "text")
    r = client.put(
        f"{FORMS}/{form.id}",
        json={"title": "T", "questions": [{"id": keep, "type": "text", "label": "only"}]},
        headers=headers,
    )
    assert r.status_code == 200
    assert [q["id"] for q in r.json()["questions"]] == [keep]


def test_put_may_change_type_without_responses(
    client: TestClient, form: Form, headers: dict[str, str]
) -> None:
    rating = qid(form, "rating")
    r = client.put(
        f"{FORMS}/{form.id}",
        json={"title": "T", "questions": [{"id": rating, "type": "text", "label": "now text"}]},
        headers=headers,
    )
    assert r.status_code == 200
    assert r.json()["questions"][0]["type"] == "text"


def test_put_with_responses_blocks_deleting_a_question(
    client: TestClient, db: Session, form: Form, headers: dict[str, str]
) -> None:
    make_response(db, form, {"rating": 5})
    keep = qid(form, "rating")
    r = client.put(
        f"{FORMS}/{form.id}",
        json={"title": "T", "questions": [{"id": keep, "type": "rating", "label": "x"}]},
        headers=headers,
    )
    assert r.status_code == 409
    assert r.json()["error"]["code"] == "form_has_responses"
    db.expire_all()
    assert len(db.get(Form, form.id).questions) == 4  # type: ignore[union-attr]


def test_put_with_responses_blocks_type_change(
    client: TestClient, db: Session, form: Form, headers: dict[str, str]
) -> None:
    make_response(db, form, {"rating": 5})
    questions = [
        {
            "id": q.id,
            "type": "text" if q.type.value == "rating" else q.type.value,
            "label": q.label,
            "options": q.options,
        }
        for q in form.questions
    ]
    r = client.put(
        f"{FORMS}/{form.id}", json={"title": "T", "questions": questions}, headers=headers
    )
    assert r.status_code == 409
    assert r.json()["error"]["code"] == "form_has_responses"


def test_put_with_responses_allows_label_edits_and_additions(
    client: TestClient, db: Session, form: Form, headers: dict[str, str]
) -> None:
    make_response(db, form, {"rating": 5})
    questions: list[dict[str, Any]] = [
        {
            "id": q.id,
            "type": q.type.value,
            "label": q.label + "!",
            "options": q.options,
            "required": q.required,
        }
        for q in form.questions
    ]
    questions.append({"type": "text", "label": "extra"})
    r = client.put(
        f"{FORMS}/{form.id}", json={"title": "T2", "questions": questions}, headers=headers
    )
    assert r.status_code == 200
    out = r.json()
    assert out["response_count"] == 1
    assert len(out["questions"]) == 5
    assert out["questions"][0]["label"].endswith("!")


def test_put_unknown_question_id_422(
    client: TestClient, form: Form, headers: dict[str, str]
) -> None:
    r = client.put(
        f"{FORMS}/{form.id}",
        json={"title": "T", "questions": [{"id": 987654, "type": "text", "label": "x"}]},
        headers=headers,
    )
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "invalid_question_id"


def test_put_cannot_steal_question_id_from_another_form(
    client: TestClient, db: Session, form: Form, other_user: User, headers: dict[str, str]
) -> None:
    foreign = make_form(db, other_user, questions=[{"type": "text", "label": "theirs"}])
    r = client.put(
        f"{FORMS}/{form.id}",
        json={
            "title": "T",
            "questions": [{"id": foreign.questions[0].id, "type": "text", "label": "x"}],
        },
        headers=headers,
    )
    assert r.status_code == 422
    db.expire_all()
    assert db.get(Question, foreign.questions[0].id).label == "theirs"  # type: ignore[union-attr]


def test_put_validation_error(client: TestClient, form: Form, headers: dict[str, str]) -> None:
    assert client.put(f"{FORMS}/{form.id}", json={"title": ""}, headers=headers).status_code == 422


# --------------------------------------------------------------------- service internals
def test_slugify_edge_cases() -> None:
    assert form_service.slugify("Hello,   World!") == "hello-world"
    assert form_service.slugify("") == "form"
    long = form_service.slugify("a" * 200)
    assert len(long) == form_service.SLUG_BASE_MAX


def test_generate_slug_gives_up_after_max_attempts(
    db: Session, monkeypatch: pytest.MonkeyPatch, user: User
) -> None:
    from app.exceptions import AppException

    make_form(db, user, slug="fixed-aaaaaaaa")
    monkeypatch.setattr(form_service, "_random_suffix", lambda: "aaaaaaaa")
    monkeypatch.setattr(form_service, "slugify", lambda t: "fixed")
    with pytest.raises(AppException) as exc:
        form_service.generate_slug(db, "anything")
    assert exc.value.code == "slug_generation_failed" and exc.value.status_code == 500


def test_create_form_retries_after_slug_race(
    db: Session, monkeypatch: pytest.MonkeyPatch, user: User
) -> None:
    """A unique-constraint collision at commit time is retried with a fresh slug."""
    from app.schemas.form import FormCreate

    make_form(db, user, slug="race-aaaaaaaa")
    slugs = iter(["race-aaaaaaaa", "race-bbbbbbbb"])
    monkeypatch.setattr(form_service, "generate_slug", lambda db_, title: next(slugs))
    out = form_service.create_form(db, user.id, FormCreate(title="Race"))
    assert out.slug == "race-bbbbbbbb"


def test_create_form_gives_up_after_repeated_collisions(
    db: Session, monkeypatch: pytest.MonkeyPatch, user: User
) -> None:
    from app.exceptions import AppException
    from app.schemas.form import FormCreate

    make_form(db, user, slug="dup-aaaaaaaa")
    monkeypatch.setattr(form_service, "generate_slug", lambda db_, title: "dup-aaaaaaaa")
    with pytest.raises(AppException) as exc:
        form_service.create_form(db, user.id, FormCreate(title="Dup"))
    assert exc.value.code == "slug_generation_failed"


def test_get_owned_form_helper(db: Session, form: Form, user: User, other_user: User) -> None:
    from app.exceptions import NotFoundError

    assert form_service.get_owned_form(db, form.id, user.id).id == form.id
    with pytest.raises(NotFoundError):
        form_service.get_owned_form(db, form.id, other_user.id)


def test_to_form_out_sorts_questions_by_position(db: Session, form: Form) -> None:
    form.questions[0].position = 99
    out = form_service.to_form_out(form, 0)
    assert out.questions[-1].id == form.questions[0].id


def test_public_form_url(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.config import settings

    monkeypatch.setattr(settings, "FRONTEND_URL", "https://x.example/")
    assert form_service.public_form_url("abc") == "https://x.example/f/abc"


def test_created_forms_have_utc_timestamps(client: TestClient, headers: dict[str, str]) -> None:
    body = client.post(FORMS, json={"title": "T"}, headers=headers).json()
    created = datetime.fromisoformat(body["created_at"].replace("Z", "+00:00"))
    if created.tzinfo is None:
        created = created.replace(tzinfo=UTC)
    assert abs(datetime.now(UTC) - created) < timedelta(minutes=5)


# ------------------------------------------------------------------ bounded path ids
@pytest.mark.parametrize(
    "path",
    [
        "forms/{n}",
        "forms/{n}/responses",
        "forms/{n}/analytics",
        "forms/{n}/analyze-pending",
        "responses/{n}",
        "responses/{n}/analyze",
    ],
)
@pytest.mark.parametrize("n", [10**30, 2_147_483_648, 0, -1])
@pytest.mark.parametrize("method", ["get", "post", "delete", "put", "patch"])
def test_out_of_range_ids_are_422_never_500(
    raw_client: TestClient, headers: dict[str, str], path: str, n: int, method: str
) -> None:
    r = raw_client.request(method, f"{API}/{path.format(n=n)}", headers=headers)
    assert r.status_code in (405, 422), (method, path, r.status_code)


def test_max_int_id_is_a_clean_404(raw_client: TestClient, headers: dict[str, str]) -> None:
    assert raw_client.get(f"{API}/forms/2147483647", headers=headers).status_code == 404
    assert raw_client.get(f"{API}/responses/2147483647", headers=headers).status_code == 404
