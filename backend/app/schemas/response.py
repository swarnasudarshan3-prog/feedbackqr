"""Schemas for review collection (public form, submissions, owner response views).

Shapes follow PRPs/api-contract.md ("Shared shapes" and "Review collection").
Other modules (Sentiment, Analytics) import ResponseOut / SentimentOut from here.
"""

from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field

from app.models import QuestionType, SentimentLabel

AnswerValue = str | int | float | list[str]


class PublicQuestionOut(BaseModel):
    """A question as shown to the public (same shape as the contract's QuestionOut)."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    type: QuestionType
    label: str
    required: bool
    options: list[str] | None = None
    position: int


class PublicFormOut(BaseModel):
    """Public view of a published form. Never exposes owner or internal ids."""

    title: str
    description: str | None = None
    slug: str
    ai_analysis_enabled: bool = True
    questions: list[PublicQuestionOut]


class AnswerIn(BaseModel):
    question_id: int
    value: Any = None


class SubmitRequest(BaseModel):
    answers: list[AnswerIn] = Field(max_length=100)
    # Honeypot: real users never see or fill this field.
    website: str | None = None


class SubmitResult(BaseModel):
    id: int
    message: str = "Thank you for your feedback"


class AnswerOut(BaseModel):
    question_id: int
    question_label: str
    question_type: QuestionType
    value: AnswerValue


class SentimentOut(BaseModel):
    label: SentimentLabel
    score: float = Field(ge=-1, le=1)
    summary: str | None = None
    themes: list[str] = Field(default_factory=list)
    analyzed_at: datetime | None = None


class ResponseOut(BaseModel):
    id: int
    form_id: int
    submitted_at: datetime
    answers: list[AnswerOut]
    sentiment: SentimentOut | None = None


class ResponsePage(BaseModel):
    items: list[ResponseOut]
    total: int
    page: int
    page_size: int
