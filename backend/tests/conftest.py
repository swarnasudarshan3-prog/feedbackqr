"""Shared fixtures for the backend test suite.

The database is SQLite in memory by default; set TEST_DATABASE_URL (e.g. a PostgreSQL URL in CI)
to run the same tests against another dialect. Nothing here touches the network.
"""

import os
from collections.abc import Callable, Generator
from datetime import UTC, datetime
from typing import Any

# --- environment: must be set BEFORE any `app` import (Settings() runs at import time) -------
TEST_DATABASE_URL = os.environ.get("TEST_DATABASE_URL", "sqlite+pysqlite://")
os.environ["DATABASE_URL"] = TEST_DATABASE_URL
os.environ["ENVIRONMENT"] = "test"
os.environ.setdefault("SECRET_KEY", "test-secret-key-not-for-production")
os.environ["ALGORITHM"] = "HS256"
os.environ["ACCESS_TOKEN_EXPIRE_MINUTES"] = "30"
os.environ["REFRESH_TOKEN_EXPIRE_DAYS"] = "7"
os.environ["FRONTEND_URL"] = "http://localhost:3000"
os.environ["ALLOWED_ORIGINS"] = '["http://localhost:3000"]'
# Never let a developer / CI key leak into tests: all sentiment tests use a fake client.
os.environ["ANTHROPIC_API_KEY"] = ""
os.environ["GOOGLE_CLIENT_ID"] = ""
os.environ["GOOGLE_CLIENT_SECRET"] = ""

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from pwdlib import PasswordHash  # noqa: E402
from pwdlib.hashers.argon2 import Argon2Hasher  # noqa: E402
from sqlalchemy import create_engine, event  # noqa: E402
from sqlalchemy.engine import Engine  # noqa: E402
from sqlalchemy.orm import Session, sessionmaker  # noqa: E402
from sqlalchemy.pool import StaticPool  # noqa: E402

import app.models  # noqa: E402, F401  (registers every table on Base.metadata)
from app.auth import jwt as _jwt_module  # noqa: E402
from app.auth.jwt import create_access_token, hash_password  # noqa: E402
from app.config import settings  # noqa: E402
from app.database import Base, get_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models import (  # noqa: E402
    Answer,
    Form,
    FormStatus,
    Question,
    QuestionType,
    Response,
    SentimentLabel,
    User,
)
from app.rate_limit import limiter  # noqa: E402
from app.services import sentiment_service  # noqa: E402

# Argon2 at production cost makes the suite slow: TESTS ONLY use the cheapest legal parameters
# (the algorithm is still Argon2id; production code keeps the library defaults).
_jwt_module._hasher = PasswordHash((Argon2Hasher(time_cost=1, memory_cost=8, parallelism=1),))
_jwt_module._DUMMY_HASH = _jwt_module._hasher.hash("not-a-real-password")

PASSWORD = "correct-horse-battery"  # >= 15 characters (the registration minimum)
CSRF_HEADERS = {"X-Requested-With": "FeedbackQR"}
API = "/api/v1"

# The real background task, kept so sentiment tests can exercise it directly.
REAL_ANALYZE_TASK = sentiment_service.analyze_response_task
REAL_GET_CLIENT = sentiment_service.get_client


def _make_engine() -> Engine:
    if TEST_DATABASE_URL.startswith("sqlite"):
        eng = create_engine(
            TEST_DATABASE_URL,
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )

        @event.listens_for(eng, "connect")
        def _fk_on(dbapi_connection: Any, _: Any) -> None:
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.close()

        return eng
    return create_engine(TEST_DATABASE_URL)


engine = _make_engine()
TestSession = sessionmaker(bind=engine, autocommit=False, autoflush=False, expire_on_commit=True)


# ----------------------------------------------------------------------------- core fixtures
@pytest.fixture
def db() -> Generator[Session, None, None]:
    """Fresh schema + session per test."""
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    session = TestSession()
    try:
        yield session
    finally:
        session.close()
        Base.metadata.drop_all(bind=engine)


@pytest.fixture(autouse=True)
def _reset_rate_limiter() -> Generator[None, None, None]:
    limiter.reset()
    yield
    limiter.reset()


@pytest.fixture
def bg_calls(monkeypatch: pytest.MonkeyPatch) -> list[int]:
    """Replace the background sentiment task with a recorder (no work happens in submits)."""
    calls: list[int] = []
    monkeypatch.setattr(sentiment_service, "analyze_response_task", calls.append)
    return calls


@pytest.fixture(autouse=True)
def _guard_external(monkeypatch: pytest.MonkeyPatch, bg_calls: list[int]) -> None:
    """Make the background task use the test DB and forbid real Anthropic clients."""
    monkeypatch.setattr(sentiment_service, "SessionLocal", TestSession)

    def _no_real_client() -> Any:
        raise AssertionError("tests must never construct a real Anthropic client")

    monkeypatch.setattr(sentiment_service, "get_client", _no_real_client)


@pytest.fixture
def client(db: Session) -> Generator[TestClient, None, None]:
    def _override() -> Generator[Session, None, None]:
        yield db

    app.dependency_overrides[get_db] = _override
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


@pytest.fixture
def raw_client(db: Session) -> Generator[TestClient, None, None]:
    """Client that returns 500 responses instead of re-raising server errors."""

    def _override() -> Generator[Session, None, None]:
        yield db

    app.dependency_overrides[get_db] = _override
    with TestClient(app, raise_server_exceptions=False) as c:
        yield c
    app.dependency_overrides.clear()


# ----------------------------------------------------------------------------- cookie helpers
def refresh_cookie_of(response: Any) -> str | None:
    """The refresh token set by a response's Set-Cookie header (None when not set)."""
    value: str | None = response.cookies.get("refresh_token")
    return value


def post_refresh(
    client: TestClient, token: str | None, headers: dict[str, str] | None = None
) -> Any:
    """POST /auth/refresh with `token` as the refresh cookie (no cookie when None)."""
    client.cookies.clear()
    send = {**CSRF_HEADERS, **(headers or {})}
    if token is not None:
        send["Cookie"] = f"refresh_token={token}"
    return client.post(f"{API}/auth/refresh", headers=send)


def post_logout(
    client: TestClient, token: str | None, headers: dict[str, str] | None = None
) -> Any:
    """POST /auth/logout with `token` as the refresh cookie (no cookie when None)."""
    client.cookies.clear()
    send = {**CSRF_HEADERS, **(headers or {})}
    if token is not None:
        send["Cookie"] = f"refresh_token={token}"
    return client.post(f"{API}/auth/logout", headers=send)


# ----------------------------------------------------------------------------- user helpers
def make_user(
    db: Session,
    email: str = "owner@example.com",
    password: str | None = PASSWORD,
    **kwargs: Any,
) -> User:
    user = User(
        email=email,
        hashed_password=hash_password(password) if password else None,
        full_name=kwargs.pop("full_name", "Test User"),
        **kwargs,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def auth_for(user: User) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_access_token(user.id)}"}


@pytest.fixture
def user(db: Session) -> User:
    return make_user(db, "owner@example.com")


@pytest.fixture
def other_user(db: Session) -> User:
    return make_user(db, "other@example.com", full_name="Other")


@pytest.fixture
def headers(user: User) -> dict[str, str]:
    return auth_for(user)


@pytest.fixture
def other_headers(other_user: User) -> dict[str, str]:
    return auth_for(other_user)


# ----------------------------------------------------------------------------- form helpers
def make_form(
    db: Session,
    owner: User,
    title: str = "Customer survey",
    status: FormStatus = FormStatus.draft,
    questions: list[dict[str, Any]] | None = None,
    slug: str | None = None,
) -> Form:
    """Create a form with questions given as dicts {type, label, required, options}."""
    form = Form(
        owner_id=owner.id,
        title=title,
        slug=slug or f"{title.lower().replace(' ', '-')}-{owner.id}x{os_token()}",
        status=status,
    )
    for pos, q in enumerate(questions or []):
        form.questions.append(
            Question(
                type=QuestionType(q["type"]),
                label=q.get("label", f"Question {pos}"),
                required=q.get("required", False),
                options=q.get("options"),
                position=pos,
            )
        )
    db.add(form)
    db.commit()
    db.refresh(form)
    return form


def os_token() -> str:
    import secrets

    return secrets.token_hex(3)


ALL_TYPES: list[dict[str, Any]] = [
    {"type": "rating", "label": "How was it?", "required": True},
    {"type": "nps", "label": "Would you recommend us?", "required": False},
    {
        "type": "choice",
        "label": "Visit type",
        "required": False,
        "options": ["Dine in", "Takeaway"],
    },
    {"type": "text", "label": "Any comments?", "required": False},
]


@pytest.fixture
def form(db: Session, user: User) -> Form:
    """Draft form with one question of every type (rating is required)."""
    return make_form(db, user, questions=ALL_TYPES)


@pytest.fixture
def published_form(db: Session, user: User) -> Form:
    return make_form(db, user, title="Published", status=FormStatus.published, questions=ALL_TYPES)


def qid(form: Form, type_: str) -> int:
    return next(q.id for q in form.questions if q.type.value == type_)


def make_response(
    db: Session,
    form: Form,
    answers: dict[str, Any] | None = None,
    submitted_at: datetime | None = None,
    sentiment: SentimentLabel | None = None,
    score: float | None = None,
    themes: list[str] | None = None,
    analyzed: bool | None = None,
) -> Response:
    """Insert a response directly. `answers` maps question type -> python value."""
    import json

    resp = Response(form_id=form.id)
    if submitted_at is not None:
        resp.submitted_at = submitted_at
    if sentiment is not None:
        resp.sentiment_label = sentiment
        resp.sentiment_score = score if score is not None else 0.0
        resp.sentiment_summary = "summary"
        resp.themes = themes if themes is not None else []
        resp.analyzed_at = datetime.now(UTC)
    elif analyzed:
        resp.analyzed_at = datetime.now(UTC)
    db.add(resp)
    db.flush()
    for type_, value in (answers or {}).items():
        db.add(Answer(response_id=resp.id, question_id=qid(form, type_), value=json.dumps(value)))
    db.commit()
    db.refresh(resp)
    return resp


@pytest.fixture
def make_resp(db: Session) -> Callable[..., Response]:
    def _factory(form: Form, **kwargs: Any) -> Response:
        return make_response(db, form, **kwargs)

    return _factory


@pytest.fixture
def anthropic_key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "ANTHROPIC_API_KEY", "test-key")
