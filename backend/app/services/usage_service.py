"""Per-owner daily cap on paid model calls (see M-05).

`try_consume` is the only way a model call is authorised: it atomically increments today's
(UTC) counter only while it is below the cap, so concurrent callers can never exceed it.
"""

import logging
from datetime import UTC, date, datetime
from typing import Any, cast

from sqlalchemy import select, update
from sqlalchemy.engine import CursorResult
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.config import settings
from app.exceptions import AppException
from app.models import AnalysisUsage

logger = logging.getLogger(__name__)


class AnalysisQuotaExceededError(AppException):
    def __init__(self) -> None:
        super().__init__(
            "Daily analysis limit reached. Try again tomorrow.", "analysis_quota_exceeded", 429
        )


def _increment(db: Session, user_id: int, day: date, cap: int) -> bool:
    """Conditional UPDATE: +1 only while calls < cap. True if a row was incremented."""
    result = db.execute(
        update(AnalysisUsage)
        .where(
            AnalysisUsage.user_id == user_id,
            AnalysisUsage.day == day,
            AnalysisUsage.calls < cap,
        )
        .values(calls=AnalysisUsage.calls + 1)
    )
    return cast("CursorResult[Any]", result).rowcount == 1


def _row_exists(db: Session, user_id: int, day: date) -> bool:
    found = db.scalar(
        select(AnalysisUsage.id).where(AnalysisUsage.user_id == user_id, AnalysisUsage.day == day)
    )
    return found is not None


def try_consume(db: Session, user_id: int, now: datetime | None = None) -> bool:
    """Consume one model-call unit for `user_id` today. False when the daily cap is reached.

    Commits (or rolls back) before returning, so no transaction/connection stays open and the
    unit is spent even if the model call that follows fails (a failed call may still be billed).
    """
    cap = settings.ANALYSIS_DAILY_CAP_PER_USER
    day = (now or datetime.now(UTC)).date()
    if _increment(db, user_id, day, cap):
        db.commit()
        return True
    if _row_exists(db, user_id, day):  # row present but at the cap
        db.rollback()
        return False
    try:  # first call of the day: create the row
        db.add(AnalysisUsage(user_id=user_id, day=day, calls=1))
        db.commit()
        return True
    except IntegrityError:
        # Lost the insert race to a concurrent first call: retry the UPDATE once.
        db.rollback()
        if _increment(db, user_id, day, cap):
            db.commit()
            return True
        db.rollback()
        return False
