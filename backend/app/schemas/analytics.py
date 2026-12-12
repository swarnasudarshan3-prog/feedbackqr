"""Schemas for the Analytics module (shapes follow PRPs/api-contract.md, Analytics section)."""

from pydantic import BaseModel, Field

from app.models import QuestionType
from app.schemas.response import ResponseOut


class SentimentCounts(BaseModel):
    positive: int = 0
    neutral: int = 0
    negative: int = 0
    unanalyzed: int = 0


class DayCount(BaseModel):
    date: str = Field(description="YYYY-MM-DD (UTC)")
    count: int


class SentimentTrendPoint(BaseModel):
    date: str = Field(description="YYYY-MM-DD (UTC)")
    positive: int = 0
    neutral: int = 0
    negative: int = 0


class QuestionStat(BaseModel):
    question_id: int
    label: str
    type: QuestionType
    avg: float | None = None
    distribution: dict[str, int] = Field(default_factory=dict)


class ThemeCount(BaseModel):
    theme: str
    count: int


class Overview(BaseModel):
    total_forms: int
    total_responses: int
    avg_rating: float | None = None
    sentiment: SentimentCounts
    responses_last_30_days: list[DayCount]


class FormAnalytics(BaseModel):
    form_id: int
    total_responses: int
    avg_rating: float | None = None
    sentiment_distribution: SentimentCounts
    volume: list[DayCount]
    sentiment_trend: list[SentimentTrendPoint]
    questions: list[QuestionStat]
    top_themes: list[ThemeCount]
    recent_negative: list[ResponseOut]
