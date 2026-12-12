"""Form business logic: ownership checks, CRUD, status rules, slugs, QR payload."""

import logging
import re
import secrets
import unicodedata
from datetime import UTC, datetime

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.config import settings
from app.exceptions import AppException, ConflictError, NotFoundError
from app.models import Form, FormStatus, Question, Response
from app.schemas.form import FormCreate, FormOut, Paginated, QuestionIn, QuestionOut

logger = logging.getLogger(__name__)

SLUG_BASE_MAX = 60
SLUG_SUFFIX_LEN = 8
SLUG_MAX_ATTEMPTS = 8


def get_owned_form(db: Session, form_id: int, user_id: int) -> Form:
    """Return the form if it belongs to the user, else raise NotFoundError (never 403)."""
    form = db.query(Form).filter(Form.id == form_id, Form.owner_id == user_id).first()
    if form is None:
        raise NotFoundError("Form")
    return form


# --------------------------------------------------------------------------- helpers
def slugify(text: str) -> str:
    """Lowercase ASCII url-safe slug base (no suffix)."""
    normalized = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode("ascii")
    slug = re.sub(r"[^a-z0-9]+", "-", normalized.lower()).strip("-")
    return slug[:SLUG_BASE_MAX].strip("-") or "form"


def _random_suffix() -> str:
    """Short lowercase [a-z0-9] suffix derived from secrets.token_urlsafe."""
    suffix = ""
    while len(suffix) < SLUG_SUFFIX_LEN:
        suffix += re.sub(r"[^a-z0-9]", "", secrets.token_urlsafe(8).lower())
    return suffix[:SLUG_SUFFIX_LEN]


def generate_slug(db: Session, title: str) -> str:
    """Slugified title + random suffix, checked for uniqueness."""
    base = slugify(title)
    for _ in range(SLUG_MAX_ATTEMPTS):
        candidate = f"{base}-{_random_suffix()}"
        exists = db.scalar(select(func.count()).select_from(Form).where(Form.slug == candidate))
        if not exists:
            return candidate
    raise AppException("Could not generate a unique form link", "slug_generation_failed", 500)


def _response_counts(db: Session, form_ids: list[int]) -> dict[int, int]:
    """One grouped query: form_id -> number of responses."""
    if not form_ids:
        return {}
    rows = db.execute(
        select(Response.form_id, func.count(Response.id))
        .where(Response.form_id.in_(form_ids))
        .group_by(Response.form_id)
    ).all()
    return {form_id: count for form_id, count in rows}


def count_responses(db: Session, form_id: int) -> int:
    """Number of responses stored for one form."""
    return _response_counts(db, [form_id]).get(form_id, 0)


def to_form_out(form: Form, response_count: int) -> FormOut:
    """Build the FormOut response schema from an ORM form (questions must be loadable)."""
    questions = sorted(form.questions, key=lambda q: (q.position, q.id))
    return FormOut(
        id=form.id,
        title=form.title,
        description=form.description,
        slug=form.slug,
        status=form.status,
        ai_analysis_enabled=form.ai_analysis_enabled,
        questions=[QuestionOut.model_validate(q) for q in questions],
        response_count=response_count,
        created_at=form.created_at,
        updated_at=form.updated_at,
    )


def _apply_question(question: Question, data: QuestionIn, position: int) -> None:
    question.type = data.type
    question.label = data.label
    question.required = data.required
    question.options = list(data.options) if data.options is not None else None
    question.position = position


# ----------------------------------------------------------------------------- CRUD
def create_form(db: Session, user_id: int, data: FormCreate) -> FormOut:
    """Create a draft form with its questions and a unique slug."""
    for attempt in range(SLUG_MAX_ATTEMPTS):
        form = Form(
            owner_id=user_id,
            title=data.title,
            description=data.description,
            slug=generate_slug(db, data.title),
            status=FormStatus.draft,
            ai_analysis_enabled=data.ai_analysis_enabled is not False,
        )
        for position, q in enumerate(data.questions):
            question = Question()
            form.questions.append(question)
            _apply_question(question, q, position)
        db.add(form)
        try:
            db.commit()
        except IntegrityError:
            # Lost a race on the unique slug: retry with a fresh suffix.
            db.rollback()
            logger.warning("Slug collision on form create (attempt %d)", attempt + 1)
            continue
        db.refresh(form)
        logger.info("Form %s created by user %s", form.id, user_id)
        return to_form_out(form, 0)
    raise AppException("Could not generate a unique form link", "slug_generation_failed", 500)


def list_forms(
    db: Session,
    user_id: int,
    page: int,
    page_size: int,
    status: FormStatus | None = None,
) -> Paginated[FormOut]:
    """Paginated own forms, newest first. Questions eager-loaded, counts in one query."""
    conditions = [Form.owner_id == user_id]
    if status is not None:
        conditions.append(Form.status == status)

    total = db.scalar(select(func.count()).select_from(Form).where(*conditions)) or 0
    forms = list(
        db.scalars(
            select(Form)
            .where(*conditions)
            .options(selectinload(Form.questions))
            .order_by(Form.created_at.desc(), Form.id.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        ).all()
    )
    counts = _response_counts(db, [f.id for f in forms])
    return Paginated[FormOut](
        items=[to_form_out(f, counts.get(f.id, 0)) for f in forms],
        total=total,
        page=page,
        page_size=page_size,
    )


def get_form(db: Session, form_id: int, user_id: int) -> FormOut:
    form = get_owned_form(db, form_id, user_id)
    return to_form_out(form, count_responses(db, form.id))


def update_form(db: Session, form_id: int, user_id: int, data: FormCreate) -> FormOut:
    """Replace a form's content. Questions are matched by id; omitted ones are deleted."""
    form = get_owned_form(db, form_id, user_id)
    if not data.questions and form.status == FormStatus.published:
        raise ConflictError(
            "A published form needs at least one question. Unpublish it first.",
            "form_needs_questions",
        )
    response_count = count_responses(db, form.id)
    has_responses = response_count > 0

    existing: dict[int, Question] = {q.id: q for q in form.questions}
    submitted_ids = {q.id for q in data.questions if q.id is not None}

    unknown = submitted_ids - existing.keys()
    if unknown:
        raise AppException(
            f"Unknown question id(s) for this form: {sorted(unknown)}",
            "invalid_question_id",
            422,
        )

    removed = [q for qid, q in existing.items() if qid not in submitted_ids]
    if has_responses:
        if removed:
            raise ConflictError(
                "Cannot delete questions from a form that already has responses",
                "form_has_responses",
            )
        for q in data.questions:
            if q.id is not None and existing[q.id].type != q.type:
                raise ConflictError(
                    "Cannot change a question's type once the form has responses",
                    "form_has_responses",
                )

    for question in removed:
        form.questions.remove(question)  # delete-orphan cascade deletes the row

    for position, q in enumerate(data.questions):
        if q.id is not None:
            question = existing[q.id]
        else:
            question = Question()
            form.questions.append(question)
        _apply_question(question, q, position)

    form.title = data.title
    form.description = data.description
    if data.ai_analysis_enabled is not None:
        form.ai_analysis_enabled = data.ai_analysis_enabled
    form.updated_at = datetime.now(UTC)
    db.commit()
    db.refresh(form)
    logger.info("Form %s updated by user %s", form.id, user_id)
    return to_form_out(form, response_count)


def delete_form(db: Session, form_id: int, user_id: int) -> None:
    form = get_owned_form(db, form_id, user_id)
    db.delete(form)
    db.commit()
    logger.info("Form %s deleted by user %s", form_id, user_id)


def set_status(db: Session, form_id: int, user_id: int, status: FormStatus) -> FormOut:
    """Change status. Publishing requires at least one question."""
    form = get_owned_form(db, form_id, user_id)
    if status == FormStatus.published:
        question_count = db.scalar(
            select(func.count()).select_from(Question).where(Question.form_id == form.id)
        )
        if not question_count:
            raise ConflictError(
                "Add at least one question before publishing", "form_has_no_questions"
            )
    form.status = status
    form.updated_at = datetime.now(UTC)
    db.commit()
    db.refresh(form)
    return to_form_out(form, count_responses(db, form.id))


# ---------------------------------------------------------------------------- QR
def public_form_url(slug: str) -> str:
    """Public URL a QR code points to: {FRONTEND_URL}/f/{slug}."""
    return f"{settings.FRONTEND_URL.rstrip('/')}/f/{slug}"
