"""Pydantic schemas for the Forms module (see PRPs/api-contract.md)."""

from datetime import datetime
from typing import Generic, TypeVar

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    StrictInt,
    StrictStr,
    field_validator,
    model_validator,
)

from app.models import FormStatus, QuestionType

T = TypeVar("T")

MAX_QUESTIONS = 50
MAX_OPTIONS = 20
MAX_OPTION_LENGTH = 200


class QuestionIn(BaseModel):
    """Question payload for create / replace (PUT matches by `id`)."""

    model_config = ConfigDict(extra="ignore")

    id: StrictInt | None = None
    type: QuestionType
    label: StrictStr = Field(min_length=1, max_length=300)
    required: StrictBool = False
    options: list[StrictStr] | None = None
    position: StrictInt | None = None

    @field_validator("label")
    @classmethod
    def _trim_label(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("label must not be blank")
        return value

    @model_validator(mode="after")
    def _check_options(self) -> "QuestionIn":
        if self.type == QuestionType.choice:
            cleaned = [opt.strip() for opt in (self.options or [])]
            cleaned = [opt for opt in cleaned if opt]
            if len(cleaned) < 2:
                raise ValueError("choice questions need at least 2 non-empty options")
            if len(cleaned) > MAX_OPTIONS:
                raise ValueError(f"choice questions allow at most {MAX_OPTIONS} options")
            if any(len(opt) > MAX_OPTION_LENGTH for opt in cleaned):
                raise ValueError(f"options must be at most {MAX_OPTION_LENGTH} characters")
            if len(set(cleaned)) != len(cleaned):
                raise ValueError("options must be unique")
            self.options = cleaned
        else:
            if self.options:
                raise ValueError("options are only allowed for choice questions")
            self.options = None  # normalise [] -> None
        return self


class FormCreate(BaseModel):
    """Body of POST /forms and PUT /forms/{id}."""

    model_config = ConfigDict(extra="ignore")

    title: StrictStr = Field(min_length=1, max_length=200)
    description: StrictStr | None = Field(default=None, max_length=2000)
    questions: list[QuestionIn] = Field(default_factory=list, max_length=MAX_QUESTIONS)
    # Omitted/null: True on create, unchanged on update.
    ai_analysis_enabled: StrictBool | None = None

    @field_validator("title")
    @classmethod
    def _trim_title(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("title must not be blank")
        return value

    @field_validator("description")
    @classmethod
    def _trim_description(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        return value or None

    @model_validator(mode="after")
    def _unique_question_ids(self) -> "FormCreate":
        ids = [q.id for q in self.questions if q.id is not None]
        if len(ids) != len(set(ids)):
            raise ValueError("duplicate question ids")
        return self


class StatusUpdate(BaseModel):
    """Body of PATCH /forms/{id}/status."""

    status: FormStatus


class QuestionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    type: QuestionType
    label: str
    required: bool
    options: list[str] | None
    position: int


class FormOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    title: str
    description: str | None
    slug: str
    status: FormStatus
    ai_analysis_enabled: bool
    questions: list[QuestionOut]
    response_count: int
    created_at: datetime
    updated_at: datetime | None


class Paginated(BaseModel, Generic[T]):
    """Generic pagination envelope: {items, total, page, page_size}."""

    items: list[T]
    total: int
    page: int
    page_size: int
