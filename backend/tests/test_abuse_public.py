"""Public submit abuse limits: per-form rate limit, 32 KiB body cap, answer-count cap."""

import json
from collections.abc import Iterator
from typing import Any

from fastapi.testclient import TestClient

from app.models import Form
from app.routers.public import MAX_BODY_BYTES
from tests.conftest import API, qid


def url(f: Form) -> str:
    return f"{API}/public/forms/{f.slug}/responses"


def valid_body(f: Form, **extra: Any) -> dict[str, Any]:
    return {"answers": [{"question_id": qid(f, "rating"), "value": 5}], **extra}


# ------------------------------------------------------------------ per-form rate limit
def test_per_form_limit_120_per_hour_across_ips(
    client: TestClient, published_form: Form, db: Any
) -> None:
    from app.main import app

    honeypot = {"answers": [], "website": "bot"}  # honeypot submissions count too
    clients = [TestClient(app, client=(f"10.0.0.{i}", 50000)) for i in range(1, 14)]
    sent = 0
    for c in clients[:12]:
        for _ in range(10):  # 10/minute per IP is the other limit
            assert c.post(url(published_form), json=honeypot).status_code == 201
            sent += 1
    assert sent == 120
    blocked = clients[12].post(url(published_form), json=honeypot)
    assert blocked.status_code == 429
    assert blocked.json()["error"]["code"] == "rate_limited"
    assert int(blocked.headers["Retry-After"]) >= 1


def test_per_form_limit_does_not_affect_other_forms(
    client: TestClient, published_form: Form, db: Any, user: Any
) -> None:
    from app.main import app
    from app.models import FormStatus
    from tests.conftest import ALL_TYPES, make_form

    other = make_form(db, user, title="Second", status=FormStatus.published, questions=ALL_TYPES)
    for i in range(12):
        c = TestClient(app, client=(f"10.1.0.{i}", 1))
        for _ in range(10):
            c.post(url(published_form), json={"answers": [], "website": "x"})
    last = TestClient(app, client=("10.1.1.1", 1))
    assert last.post(url(published_form), json={"answers": [], "website": "x"}).status_code == 429
    ok = TestClient(app, client=("10.1.1.2", 1)).post(url(other), json=valid_body(other))
    assert ok.status_code == 201


# --------------------------------------------------------------------------- body size
def test_oversized_content_length_is_413(client: TestClient, published_form: Form) -> None:
    body = valid_body(published_form, website="x" * (MAX_BODY_BYTES + 1))
    r = client.post(url(published_form), json=body)
    assert r.status_code == 413
    assert r.json()["error"]["code"] == "payload_too_large"


def test_oversized_body_without_content_length_is_413(
    client: TestClient, published_form: Form
) -> None:
    def chunks() -> Iterator[bytes]:
        for _ in range(40):
            yield b" " * 1024  # chunked upload: no Content-Length header

    r = client.post(
        url(published_form), content=chunks(), headers={"content-type": "application/json"}
    )
    assert r.status_code == 413
    assert r.json()["error"]["code"] == "payload_too_large"


def test_chunked_body_within_limit_is_still_processed(
    client: TestClient, published_form: Form
) -> None:
    raw = json.dumps(valid_body(published_form)).encode()

    def chunks() -> Iterator[bytes]:
        yield raw[:10]
        yield raw[10:]

    r = client.post(
        url(published_form), content=chunks(), headers={"content-type": "application/json"}
    )
    assert r.status_code == 201


def test_body_at_the_limit_is_accepted(client: TestClient, published_form: Form) -> None:
    padding = MAX_BODY_BYTES - len(json.dumps(valid_body(published_form, website="")).encode())
    r = client.post(url(published_form), json=valid_body(published_form, website=" " * padding))
    assert len(json.dumps(valid_body(published_form, website=" " * padding)).encode()) == (
        MAX_BODY_BYTES
    )
    assert r.status_code == 201


def test_oversized_body_is_rejected_before_rate_limit_counting(
    client: TestClient, published_form: Form
) -> None:
    big = valid_body(published_form, website="x" * (MAX_BODY_BYTES + 1))
    for _ in range(15):
        assert client.post(url(published_form), json=big).status_code == 413
    assert client.post(url(published_form), json=valid_body(published_form)).status_code == 201


# ------------------------------------------------------------------------ answer count
def test_more_than_100_answers_is_422(client: TestClient, published_form: Form) -> None:
    item = {"question_id": qid(published_form, "rating"), "value": 5}
    r = client.post(url(published_form), json={"answers": [item] * 101})
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "validation_error"
    assert "answers" in r.json()["error"]["message"]


def test_exactly_100_answers_passes_schema(client: TestClient, published_form: Form) -> None:
    item = {"question_id": qid(published_form, "rating"), "value": 5}
    r = client.post(url(published_form), json={"answers": [item] * 100})
    assert r.status_code == 422  # past the schema, rejected by the form's own question count
    assert "too many answers" in r.json()["error"]["message"]
