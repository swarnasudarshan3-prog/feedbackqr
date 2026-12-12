"""Schemas for the sentiment module (see PRPs/api-contract.md, "Sentiment")."""

import math
from typing import Any

from pydantic import BaseModel, Field, field_validator

from app.models import SentimentLabel

MAX_SUMMARY_LENGTH = 140
MAX_THEMES = 5
MAX_THEME_LENGTH = 30


class AnalyzePendingOut(BaseModel):
    queued: int
    remaining: int


class SentimentVerdict(BaseModel):
    """Strictly validated model output. Anything that does not fit is rejected (fail closed)."""

    label: SentimentLabel
    score: float
    summary: str = ""
    themes: list[str] = Field(default_factory=list)

    @field_validator("label", mode="before")
    @classmethod
    def _normalize_label(cls, value: Any) -> Any:
        return value.strip().lower() if isinstance(value, str) else value

    @field_validator("score", mode="before")
    @classmethod
    def _clamp_score(cls, value: Any) -> float:
        if isinstance(value, bool) or not isinstance(value, int | float):
            raise ValueError("score must be a number")
        number = float(value)
        if math.isnan(number):
            raise ValueError("score must not be NaN")
        return max(-1.0, min(1.0, number))

    @field_validator("summary", mode="before")
    @classmethod
    def _clean_summary(cls, value: Any) -> str:
        if value is None:
            return ""
        if not isinstance(value, str):
            raise ValueError("summary must be a string")
        return " ".join(value.split())[:MAX_SUMMARY_LENGTH]

    @field_validator("themes", mode="before")
    @classmethod
    def _clean_themes(cls, value: Any) -> list[str]:
        if value is None:
            return []
        if not isinstance(value, list):
            raise ValueError("themes must be a list")
        themes: list[str] = []
        for item in value:
            if not isinstance(item, str):
                continue
            tag = " ".join(item.split()).lower()[:MAX_THEME_LENGTH].strip()
            if tag and tag not in themes:
                themes.append(tag)
            if len(themes) >= MAX_THEMES:
                break
        return themes
