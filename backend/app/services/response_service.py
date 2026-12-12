"""Review collection services: public form lookup, submission, owner listing and deletion.

Customer answer text is untrusted and private: it is never logged here.
"""

import json
import logging
from typing import Any, Literal

from sqlalchemy import func
from sqlalchemy.orm import Session, selectinload

from app.exceptions import AppException, NotFoundError
from app.models import Answer, Form, FormStatus, Question, QuestionType, Response
from app.schemas.response import (
    AnswerOut,
    ResponseOut,
    ResponsePage,
    SentimentOut,
    SubmitRequest,
)
from app.services.form_service import get_owned_form

logger = logging.getLogger(__name__)

MAX_TEXT_LENGTH = 2000
SentimentFilter = Literal["positive", "neutral", "negative", "unanalyzed"]


class FormClosedError(AppException):
    def __init__(self) -> None:
        super().__init__("This form is no longer accepting responses", "form_closed", 410)


class SubmissionValidationError(AppException):
    def __init__(self, message: str) -> None:
        super().__init__(message, "validation_error", 422)


# ---------------------------------------------------------------- serializers


def _decode_value(raw: str) -> Any:
    try:
        return json.loads(raw)
    except (TypeError, ValueError):
        return raw


def to_response_out(response: Response) -> ResponseOut:
    """Serialize a Response (answers + questions must be loadable) to ResponseOut."""
    answers = sorted(response.answers, key=lambda a: (a.question.position, a.id))
    answer_outs = [
        AnswerOut(
            question_id=a.question_id,
            question_label=a.question.label,
            question_type=a.question.type,
            value=_decode_value(a.value),
        )
        for a in answers
    ]
    sentiment: SentimentOut | None = None
    if response.sentiment_label is not None:
        themes = response.themes if isinstance(response.themes, list) else []
        sentiment = SentimentOut(
            label=response.sentiment_label,
            score=response.sentiment_score if response.sentiment_score is not None else 0.0,
            summary=response.sentiment_summary,
            themes=[str(t) for t in themes],
            analyzed_at=response.analyzed_at,
        )
    return ResponseOut(
        id=response.id,
        form_id=response.form_id,
        submitted_at=response.submitted_at,
        answers=answer_outs,
        sentiment=sentiment,
    )


# --------------------------------------------------------------------- public


def _get_form_by_slug(db: Session, slug: str) -> Form:
    form = (
        db.query(Form)
        .options(selectinload(Form.questions))
        .filter(Form.slug == slug)
        .first()
    )
    if form is None or form.status == FormStatus.draft:
        raise NotFoundError("Form")
    if form.status == FormStatus.closed:
        raise FormClosedError()
    return form


def get_public_form(db: Session, slug: str) -> Form:
    """Return a published form for public display (404 draft/unknown, 410 closed)."""
    return _get_form_by_slug(db, slug)


def _clean_answer(question: Question, value: Any) -> str | None:
    """Validate one answer. Returns the JSON-encoded value, None if blank and optional.

    Raises ValueError with a safe message (no customer text) on invalid input.
    """
    if isinstance(value, str):
        value = value.strip()
    blank = value is None or value == ""
    if blank:
        if question.required:
            raise ValueError("this question is required")
        return None

    if question.type == QuestionType.rating:
        if isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= 5:
            raise ValueError("must be an integer from 1 to 5")
    elif question.type == QuestionType.nps:
        if isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= 10:
            raise ValueError("must be an integer from 0 to 10")
    elif question.type == QuestionType.choice:
        options = question.options if isinstance(question.options, list) else []
        if not isinstance(value, str) or value not in options:
            raise ValueError("must be one of the available options")
    else:  # text
        if not isinstance(value, str):
            raise ValueError("must be text")
        if len(value) > MAX_TEXT_LENGTH:
            raise ValueError(f"must be at most {MAX_TEXT_LENGTH} characters")
    return json.dumps(value)


def submit_response(db: Session, slug: str, payload: SubmitRequest) -> tuple[int, bool]:
    """Validate and store a public submission.

    Returns (response_id, stored). stored is False for honeypot hits (nothing is saved).
    """
    form = _get_form_by_slug(db, slug)

    if payload.website and payload.website.strip():
        logger.info("honeypot triggered for form_id=%s", form.id)
        return 0, False

    questions = {q.id: q for q in form.questions}
    errors: list[str] = []
    if len(payload.answers) > len(questions):
        raise SubmissionValidationError("answers: too many answers")

    seen: set[int] = set()
    cleaned: dict[int, str] = {}
    for item in payload.answers:
        qid = item.question_id
        question = questions.get(qid)
        if question is None:
            errors.append(f"answers.{qid}: unknown question")
            continue
        if qid in seen:
            errors.append(f"answers.{qid}: duplicate answer")
            continue
        seen.add(qid)
        try:
            encoded = _clean_answer(question, item.value)
        except ValueError as exc:
            errors.append(f"answers.{qid}: {exc}")
            continue
        if encoded is not None:
            cleaned[qid] = encoded

    for qid, question in questions.items():
        if question.required and qid not in seen:
            errors.append(f"answers.{qid}: this question is required")
    if errors:
        raise SubmissionValidationError("; ".join(errors))

    response = Response(form_id=form.id)
    db.add(response)
    db.flush()
    for qid, encoded in cleaned.items():
        db.add(Answer(response_id=response.id, question_id=qid, value=encoded))
    db.commit()
    logger.info("response stored: response_id=%s form_id=%s", response.id, form.id)
    return response.id, True


# ---------------------------------------------------------------------- owner


def _eager() -> Any:
    return selectinload(Response.answers).selectinload(Answer.question)


def get_owned_response(db: Session, response_id: int, user_id: int) -> Response:
    """Return the response if its form belongs to the user, else NotFoundError (404)."""
    response = (
        db.query(Response)
        .join(Form, Response.form_id == Form.id)
        .options(_eager())
        .filter(Response.id == response_id, Form.owner_id == user_id)
        .first()
    )
    if response is None:
        raise NotFoundError("Response")
    return response


def list_responses(
    db: Session,
    form_id: int,
    user_id: int,
    page: int,
    page_size: int,
    sentiment: SentimentFilter | None = None,
) -> ResponsePage:
    """Paginated responses of an owned form, newest first."""
    get_owned_form(db, form_id, user_id)
    query = db.query(Response).filter(Response.form_id == form_id)
    if sentiment == "unanalyzed":
        query = query.filter(Response.sentiment_label.is_(None))
    elif sentiment is not None:
        query = query.filter(Response.sentiment_label == sentiment)

    total = query.with_entities(func.count(Response.id)).scalar() or 0
    rows = (
        query.options(_eager())
        .order_by(Response.submitted_at.desc(), Response.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
        .all()
    )
    return ResponsePage(
        items=[to_response_out(r) for r in rows],
        total=total,
        page=page,
        page_size=page_size,
    )


def delete_response(db: Session, response_id: int, user_id: int) -> None:
    response = get_owned_response(db, response_id, user_id)
    db.delete(response)
    db.commit()
