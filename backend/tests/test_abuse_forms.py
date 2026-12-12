"""A published form cannot be edited down to zero questions (409 form_needs_questions)."""

from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.models import Form, FormStatus, User
from tests.conftest import ALL_TYPES, API, make_form

MESSAGE = "A published form needs at least one question. Unpublish it first."


def body(questions: list[dict[str, Any]]) -> dict[str, Any]:
    return {"title": "Edited", "description": None, "questions": questions}


def test_published_form_cannot_be_emptied(
    client: TestClient, published_form: Form, headers: dict[str, str]
) -> None:
    r = client.put(f"{API}/forms/{published_form.id}", json=body([]), headers=headers)
    assert r.status_code == 409
    assert r.json() == {"error": {"code": "form_needs_questions", "message": MESSAGE}}
    kept = client.get(f"{API}/forms/{published_form.id}", headers=headers).json()
    assert len(kept["questions"]) == len(ALL_TYPES) and kept["title"] != "Edited"


@pytest.mark.parametrize("status", [FormStatus.draft, FormStatus.closed])
def test_draft_and_closed_forms_may_be_saved_empty(
    client: TestClient, db: Session, user: User, headers: dict[str, str], status: FormStatus
) -> None:
    f = make_form(db, user, status=status, questions=ALL_TYPES)
    r = client.put(f"{API}/forms/{f.id}", json=body([]), headers=headers)
    assert r.status_code == 200 and r.json()["questions"] == []


def test_published_form_can_still_be_edited_with_questions(
    client: TestClient, published_form: Form, headers: dict[str, str]
) -> None:
    current = client.get(f"{API}/forms/{published_form.id}", headers=headers).json()["questions"]
    r = client.put(f"{API}/forms/{published_form.id}", json=body(current), headers=headers)
    assert r.status_code == 200, r.text and r.json()["title"] == "Edited"


def test_unpublish_then_empty_is_allowed(
    client: TestClient, published_form: Form, headers: dict[str, str]
) -> None:
    url = f"{API}/forms/{published_form.id}"
    unpublish = client.patch(f"{url}/status", json={"status": "draft"}, headers=headers)
    assert unpublish.status_code == 200
    assert client.put(url, json=body([]), headers=headers).status_code == 200


def test_publishing_still_requires_a_question(
    client: TestClient, db: Session, user: User, headers: dict[str, str]
) -> None:
    f = make_form(db, user, questions=[])
    r = client.patch(f"{API}/forms/{f.id}/status", json={"status": "published"}, headers=headers)
    assert r.status_code == 409
    assert r.json()["error"]["code"] == "form_has_no_questions"


def test_other_users_published_form_is_404_not_409(
    client: TestClient, published_form: Form, other_headers: dict[str, str]
) -> None:
    r = client.put(f"{API}/forms/{published_form.id}", json=body([]), headers=other_headers)
    assert r.status_code == 404
