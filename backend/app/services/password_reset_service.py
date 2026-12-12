"""Password reset: issue single-use emailed tokens and spend them to set a new password."""

import logging
import secrets
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.auth.jwt import hash_password, hash_token
from app.config import settings
from app.exceptions import AppException
from app.models import PasswordResetToken, User
from app.services import auth_service

logger = logging.getLogger(__name__)

# One reset email per account per window: stops the endpoint being used to spam an inbox.
MIN_SECONDS_BETWEEN_REQUESTS = 60


def _now() -> datetime:
    return datetime.now(UTC)


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=UTC)


def build_reset_link(token: str) -> str:
    # The token goes in the URL fragment so it is never sent to a server, logged or put in Referer.
    return f"{settings.FRONTEND_URL.rstrip('/')}/reset-password#token={token}"


def request_reset(db: Session, email: str) -> tuple[str, str] | None:
    """Create a reset token for an active account.

    Returns (recipient address, plaintext token) to email, or None when nothing is to be sent
    (unknown or disabled account, or a link was requested moments ago). Callers must answer the
    client identically in every case.
    """
    user = auth_service.get_user_by_email(db, email)
    if user is None or not user.is_active:
        return None
    now = _now()
    recent = db.scalar(
        select(PasswordResetToken.id).where(
            PasswordResetToken.user_id == user.id,
            PasswordResetToken.used_at.is_(None),
            PasswordResetToken.created_at > now - timedelta(seconds=MIN_SECONDS_BETWEEN_REQUESTS),
        )
    )
    if recent is not None:
        return None
    # Only the newest link works: supersede any earlier unused ones.
    db.execute(
        update(PasswordResetToken)
        .where(PasswordResetToken.user_id == user.id, PasswordResetToken.used_at.is_(None))
        .values(used_at=now)
    )
    token = secrets.token_urlsafe(32)
    db.add(
        PasswordResetToken(
            user_id=user.id,
            token_hash=hash_token(token),
            expires_at=now + timedelta(minutes=settings.PASSWORD_RESET_EXPIRE_MINUTES),
        )
    )
    db.commit()
    logger.info("password reset requested user_id=%s", user.id)
    return user.email, token


def _invalid() -> AppException:
    return AppException(
        "This reset link is invalid or has expired.", code="invalid_reset_token", status_code=400
    )


def reset_password(db: Session, token: str, new_password: str) -> None:
    """Spend the token and set the new password; signs the account out everywhere."""
    row = db.scalar(
        select(PasswordResetToken).where(PasswordResetToken.token_hash == hash_token(token))
    )
    now = _now()
    if row is None or row.used_at is not None or _aware(row.expires_at) <= now:
        raise _invalid()
    user = db.get(User, row.user_id)
    if user is None or not user.is_active:
        raise _invalid()
    # Atomic claim: of two simultaneous requests with the same token only one can win.
    claimed: Any = db.execute(
        update(PasswordResetToken)
        .where(PasswordResetToken.id == row.id, PasswordResetToken.used_at.is_(None))
        .values(used_at=now)
        .execution_options(synchronize_session=False)
    )
    if claimed.rowcount != 1:
        db.rollback()
        raise _invalid()
    user.hashed_password = hash_password(new_password)
    # Owning the inbox proves the address, which also defuses a pre-registered account.
    user.is_verified = True
    # Any other outstanding link for this account is now dead too.
    db.execute(
        update(PasswordResetToken)
        .where(PasswordResetToken.user_id == user.id, PasswordResetToken.used_at.is_(None))
        .values(used_at=now)
    )
    auth_service.revoke_all_sessions(db, user.id)
    db.commit()
    logger.info("password reset completed user_id=%s", user.id)
