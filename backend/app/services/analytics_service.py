"""Analytics services: dashboard overview and per-form analytics.

Everything is scoped to the current user's forms. Counting is done in SQL with GROUP BY;
only small grouped result sets (days x labels, question x value) are post-processed in
Python. "Unanalyzed" means ``Response.sentiment_label IS NULL``. Days are UTC.

Window semantics for the per-form endpoint: ``days`` covers today (UTC) and the
``days - 1`` days before it. total_responses, avg_rating, sentiment_distribution, volume,
sentiment_trend, question stats, top_themes and recent_negative all use that window.
The overview is all-time except ``responses_last_30_days``.
"""

import json
import logging
from collections import Counter
from collections.abc import Iterable
from datetime import UTC, date, datetime, time, timedelta
from typing import Any

from sqlalchemy import Date, cast, func, select
from sqlalchemy.orm import Session, selectinload

from app.models import Answer, Form, Question, QuestionType, Response, SentimentLabel
from app.schemas.analytics import (
    DayCount,
    FormAnalytics,
    Overview,
    QuestionStat,
    SentimentCounts,
    SentimentTrendPoint,
    ThemeCount,
)
from app.services.form_service import get_owned_form
from app.services.response_service import to_response_out

logger = logging.getLogger(__name__)

OVERVIEW_DAYS = 30
TOP_THEMES_LIMIT = 10
# Safety cap on rows fetched for theme counting (most recent analyzed responses first).
THEME_ROW_CAP = 5000
RECENT_NEGATIVE_LIMIT = 5


# ------------------------------------------------------------------ helpers


def _today_utc() -> date:
    return datetime.now(UTC).date()


def _window(days: int) -> tuple[list[date], datetime]:
    """Return the ascending list of `days` UTC dates ending today, and the window start."""
    today = _today_utc()
    dates = [today - timedelta(days=i) for i in range(days - 1, -1, -1)]
    start = datetime.combine(dates[0], time.min, tzinfo=UTC)
    return dates, start


def _day_expr(db: Session) -> Any:
    """SQL expression bucketing submitted_at into a UTC calendar date.

    PostgreSQL converts timestamptz to UTC explicitly (date() alone would use the
    session time zone). SQLite stores naive UTC, so date() is already correct.
    """
    if db.get_bind().dialect.name == "postgresql":
        return cast(func.timezone("UTC", Response.submitted_at), Date)
    return func.date(Response.submitted_at)


def _label_key(label: Any) -> str:
    """Normalize a (possibly NULL) sentiment label to a SentimentCounts key."""
    if label is None:
        return "unanalyzed"
    return label.value if isinstance(label, SentimentLabel) else str(label)


def _numeric_mean(rows: Iterable[tuple[Any, int]]) -> float | None:
    """Mean of JSON-encoded numeric answer values weighted by their counts."""
    total = 0.0
    n = 0
    for raw, count in rows:
        try:
            value = json.loads(raw)
        except (TypeError, ValueError):
            continue
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            continue
        total += float(value) * count
        n += count
    return round(total / n, 2) if n else None


def _fill_days(
    dates: list[date], per_day: dict[str, SentimentCounts]
) -> tuple[list[DayCount], list[SentimentTrendPoint]]:
    volume: list[DayCount] = []
    trend: list[SentimentTrendPoint] = []
    empty = SentimentCounts()
    for d in dates:
        key = d.isoformat()
        c = per_day.get(key, empty)
        volume.append(
            DayCount(date=key, count=c.positive + c.neutral + c.negative + c.unanalyzed)
        )
        trend.append(
            SentimentTrendPoint(
                date=key, positive=c.positive, neutral=c.neutral, negative=c.negative
            )
        )
    return volume, trend


def _day_label_counts(
    db: Session, form_filter: Any, start: datetime
) -> tuple[dict[str, SentimentCounts], SentimentCounts]:
    """One GROUP BY (day, label) query -> per-day counts and the window's totals."""
    day = _day_expr(db)
    stmt = (
        select(day, Response.sentiment_label, func.count(Response.id))
        .join(Form, Response.form_id == Form.id)
        .where(form_filter, Response.submitted_at >= start)
        .group_by(day, Response.sentiment_label)
    )
    per_day: dict[str, SentimentCounts] = {}
    totals = SentimentCounts()
    for day_value, label, count in db.execute(stmt).all():
        key = _label_key(label)
        bucket = per_day.setdefault(str(day_value), SentimentCounts())
        setattr(bucket, key, getattr(bucket, key) + count)
        setattr(totals, key, getattr(totals, key) + count)
    return per_day, totals


# ------------------------------------------------------------------ overview


def get_overview(db: Session, user_id: int) -> Overview:
    """Dashboard overview across all of the user's forms."""
    total_forms = (
        db.execute(select(func.count(Form.id)).where(Form.owner_id == user_id)).scalar() or 0
    )

    sentiment = SentimentCounts()
    label_stmt = (
        select(Response.sentiment_label, func.count(Response.id))
        .join(Form, Response.form_id == Form.id)
        .where(Form.owner_id == user_id)
        .group_by(Response.sentiment_label)
    )
    for label, count in db.execute(label_stmt).all():
        key = _label_key(label)
        setattr(sentiment, key, getattr(sentiment, key) + count)
    total_responses = (
        sentiment.positive + sentiment.neutral + sentiment.negative + sentiment.unanalyzed
    )

    rating_stmt = (
        select(Answer.value, func.count(Answer.id))
        .join(Question, Answer.question_id == Question.id)
        .join(Form, Question.form_id == Form.id)
        .where(Form.owner_id == user_id, Question.type == QuestionType.rating)
        .group_by(Answer.value)
    )
    avg_rating = _numeric_mean((v, c) for v, c in db.execute(rating_stmt).all())

    dates, start = _window(OVERVIEW_DAYS)
    per_day, _ = _day_label_counts(db, Form.owner_id == user_id, start)
    volume, _trend = _fill_days(dates, per_day)

    return Overview(
        total_forms=total_forms,
        total_responses=total_responses,
        avg_rating=avg_rating,
        sentiment=sentiment,
        responses_last_30_days=volume,
    )


# ---------------------------------------------------------------- form level


def _question_stats(
    db: Session, form_id: int, start: datetime
) -> tuple[list[QuestionStat], float | None]:
    """Per-question avg/distribution plus the form-wide mean rating (SQL GROUP BY)."""
    questions = list(
        db.execute(
            select(Question)
            .where(Question.form_id == form_id)
            .order_by(Question.position, Question.id)
        )
        .scalars()
        .all()
    )
    non_text_ids = [q.id for q in questions if q.type != QuestionType.text]
    grouped: dict[int, list[tuple[str, int]]] = {}
    if non_text_ids:
        stmt = (
            select(Answer.question_id, Answer.value, func.count(Answer.id))
            .join(Response, Answer.response_id == Response.id)
            .where(
                Response.form_id == form_id,
                Response.submitted_at >= start,
                Answer.question_id.in_(non_text_ids),
            )
            .group_by(Answer.question_id, Answer.value)
        )
        for qid, value, count in db.execute(stmt).all():
            grouped.setdefault(qid, []).append((value, count))

    stats: list[QuestionStat] = []
    rating_rows: list[tuple[str, int]] = []
    for q in questions:
        rows = grouped.get(q.id, [])
        distribution: dict[str, int] = {}
        for raw, count in rows:
            try:
                decoded = json.loads(raw)
            except (TypeError, ValueError):
                decoded = raw
            key = decoded if isinstance(decoded, str) else json.dumps(decoded)
            distribution[key] = distribution.get(key, 0) + count
        numeric = q.type in (QuestionType.rating, QuestionType.nps)
        if q.type == QuestionType.rating:
            rating_rows.extend(rows)
        stats.append(
            QuestionStat(
                question_id=q.id,
                label=q.label,
                type=q.type,
                avg=_numeric_mean(rows) if numeric else None,
                distribution=distribution,
            )
        )
    return stats, _numeric_mean(rating_rows)


def _top_themes(db: Session, form_id: int, start: datetime) -> list[ThemeCount]:
    """Top themes from analyzed responses in the window (reads at most THEME_ROW_CAP rows)."""
    stmt = (
        select(Response.themes)
        .where(
            Response.form_id == form_id,
            Response.submitted_at >= start,
            Response.sentiment_label.is_not(None),
            Response.themes.is_not(None),
        )
        .order_by(Response.submitted_at.desc(), Response.id.desc())
        .limit(THEME_ROW_CAP)
    )
    counts: Counter[str] = Counter()
    display: dict[str, str] = {}
    for (themes,) in db.execute(stmt).all():
        if not isinstance(themes, list):
            continue
        for theme in themes:
            text = str(theme).strip()
            if not text:
                continue
            key = text.casefold()
            display.setdefault(key, text)
            counts[key] += 1
    ranked = sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))[:TOP_THEMES_LIMIT]
    return [ThemeCount(theme=display[k], count=c) for k, c in ranked]


def get_form_analytics(db: Session, form_id: int, user_id: int, days: int) -> FormAnalytics:
    """Analytics for one owned form over the last `days` days (404 if not owned)."""
    get_owned_form(db, form_id, user_id)
    dates, start = _window(days)

    per_day, totals = _day_label_counts(db, Form.id == form_id, start)
    volume, trend = _fill_days(dates, per_day)
    total_responses = totals.positive + totals.neutral + totals.negative + totals.unanalyzed

    questions, avg_rating = _question_stats(db, form_id, start)
    themes = _top_themes(db, form_id, start)

    negatives = (
        db.execute(
            select(Response)
            .where(
                Response.form_id == form_id,
                Response.submitted_at >= start,
                Response.sentiment_label == SentimentLabel.negative,
            )
            .options(selectinload(Response.answers).selectinload(Answer.question))
            .order_by(Response.submitted_at.desc(), Response.id.desc())
            .limit(RECENT_NEGATIVE_LIMIT)
        )
        .scalars()
        .all()
    )

    logger.info(
        "analytics computed: form_id=%s days=%s responses=%s", form_id, days, total_responses
    )
    return FormAnalytics(
        form_id=form_id,
        total_responses=total_responses,
        avg_rating=avg_rating,
        sentiment_distribution=totals,
        volume=volume,
        sentiment_trend=trend,
        questions=questions,
        top_themes=themes,
        recent_negative=[to_response_out(r) for r in negatives],
    )
