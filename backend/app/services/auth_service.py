"""Auth business logic: registration, login, refresh rotation, logout, Google sign-in."""

import hmac
import logging
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.auth.jwt import (
    OAUTH_STATE,
    REFRESH,
    create_access_token,
    create_refresh_token,
    decode_token,
    get_subject_id,
    hash_password,
    hash_token,
    verify_password,
)
from app.auth.oauth import GoogleProfile
from app.exceptions import AppException, ConflictError, UnauthorizedError
from app.models import RefreshToken, User

logger = logging.getLogger(__name__)

# A rotated refresh token presented again within this window is almost certainly a second
# browser tab racing the first: reject it without revoking the family.
REFRESH_REUSE_GRACE_SECONDS = 10


@dataclass(frozen=True)
class TokenPair:
    """Freshly issued credentials. The router sends `access_token` in the body and
    `refresh_token` only as an httpOnly cookie."""

    access_token: str
    refresh_token: str


def normalize_email(email: str) -> str:
    return email.strip().lower()


def get_user_by_email(db: Session, email: str) -> User | None:
    return db.scalar(select(User).where(User.email == normalize_email(email)))


def register_user(db: Session, email: str, password: str, full_name: str | None) -> User:
    email = normalize_email(email)
    if get_user_by_email(db, email) is not None:
        raise ConflictError("Email already registered", code="email_exists")
    user = User(email=email, hashed_password=hash_password(password), full_name=full_name)
    db.add(user)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise ConflictError("Email already registered", code="email_exists") from None
    db.refresh(user)
    logger.info("user registered id=%s", user.id)
    return user


def issue_tokens(db: Session, user: User) -> TokenPair:
    """Create an access/refresh pair and persist the refresh token's hash."""
    refresh, expires_at = create_refresh_token(user.id)
    db.add(RefreshToken(user_id=user.id, token_hash=hash_token(refresh), expires_at=expires_at))
    db.commit()
    return TokenPair(access_token=create_access_token(user.id), refresh_token=refresh)


def authenticate(db: Session, email: str, password: str) -> TokenPair:
    user = get_user_by_email(db, email)
    hashed = user.hashed_password if user else None
    # verify_password always does a hash comparison, even for unknown / Google-only users.
    if not verify_password(password, hashed) or user is None:
        raise UnauthorizedError("Incorrect email or password", code="invalid_credentials")
    if not user.is_active:
        raise UnauthorizedError("Incorrect email or password", code="invalid_credentials")
    return issue_tokens(db, user)


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=UTC)


def _revoke_all_for_user(db: Session, user_id: int) -> None:
    db.execute(
        update(RefreshToken)
        .where(RefreshToken.user_id == user_id, RefreshToken.revoked.is_(False))
        .values(revoked=True)
    )


def revoke_all_sessions(db: Session, user_id: int) -> None:
    """Revoke every refresh token of the user (caller commits)."""
    _revoke_all_for_user(db, user_id)


def _find_refresh_row(db: Session, token: str) -> RefreshToken | None:
    return db.scalar(select(RefreshToken).where(RefreshToken.token_hash == hash_token(token)))


def _reject_revoked(db: Session, row: RefreshToken) -> UnauthorizedError:
    """Build the 401 for an already-revoked refresh token (revoking the family if it is theft)."""
    now = datetime.now(UTC)
    if row.rotated_at is not None and now - _aware(row.rotated_at) <= timedelta(
        seconds=REFRESH_REUSE_GRACE_SECONDS
    ):
        return UnauthorizedError("Token was already refreshed", code="refresh_token_rotated")
    # Reuse of an old rotated/revoked token: assume theft, kill the whole family.
    _revoke_all_for_user(db, row.user_id)
    db.commit()
    logger.warning("refresh token reuse detected user_id=%s", row.user_id)
    return UnauthorizedError("Invalid refresh token", code="invalid_token")


def _claim_rotation(db: Session, row_id: int) -> bool:
    """Atomically mark the token rotated; True only for the single caller that wins."""
    result: Any = db.execute(
        update(RefreshToken)
        .where(RefreshToken.id == row_id, RefreshToken.revoked.is_(False))
        .values(revoked=True, rotated_at=datetime.now(UTC))
        .execution_options(synchronize_session=False)
    )
    return bool(result.rowcount == 1)


def refresh_tokens(db: Session, refresh_token: str) -> TokenPair:
    """Rotate: validate the presented refresh token, atomically revoke it, issue a new pair."""
    payload = decode_token(refresh_token, REFRESH)
    user_id = get_subject_id(payload)
    row = _find_refresh_row(db, refresh_token)
    if row is None or row.user_id != user_id:
        raise UnauthorizedError("Invalid refresh token")
    if row.revoked:
        raise _reject_revoked(db, row)
    if _aware(row.expires_at) <= datetime.now(UTC):
        raise UnauthorizedError("Invalid refresh token")
    user = db.get(User, user_id)
    if user is None or not user.is_active:
        raise UnauthorizedError("Invalid refresh token")
    if not _claim_rotation(db, row.id):
        # Lost a concurrent rotation: another request already minted the child.
        db.rollback()
        db.refresh(row)
        raise _reject_revoked(db, row)
    return issue_tokens(db, user)  # commits the revocation together with the new row


def logout(db: Session, refresh_token: str) -> None:
    """Revoke the given refresh token. Idempotent: unknown/invalid tokens are ignored."""
    row = _find_refresh_row(db, refresh_token)
    if row is not None and not row.revoked:
        row.revoked = True
        db.commit()


def google_login(db: Session, profile: GoogleProfile) -> TokenPair:
    """Link or create the user for a verified Google profile and issue tokens."""
    if not profile.email_verified:
        raise UnauthorizedError("Google email is not verified", code="oauth_email_unverified")

    user = db.scalar(select(User).where(User.google_id == profile.google_id))
    if user is None:
        user = get_user_by_email(db, profile.email)
        if user is not None and user.google_id not in (None, profile.google_id):
            raise ConflictError("Account is linked to a different Google identity")
    if user is None:
        user = User(
            email=profile.email,
            hashed_password=None,
            full_name=profile.full_name,
            google_id=profile.google_id,
            avatar_url=profile.avatar_url,
            is_verified=True,
        )
        db.add(user)
    else:
        if not user.is_active:
            raise UnauthorizedError("Account is disabled")
        if not user.is_verified and user.google_id is None:
            # Pre-hijacking defence: email is never verified at password signup, so whoever
            # registered this address first may be an attacker. The Google-verified owner takes
            # over: the pre-registered password stops working and every session is revoked.
            user.hashed_password = None
            _revoke_all_for_user(db, user.id)
            logger.warning(
                "unverified password account linked to Google; credentials reset user_id=%s",
                user.id,
            )
        user.google_id = profile.google_id
        user.is_verified = True
        if not user.avatar_url and profile.avatar_url:
            user.avatar_url = profile.avatar_url
        if not user.full_name and profile.full_name:
            user.full_name = profile.full_name
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise ConflictError("Email already registered", code="email_exists") from None
    db.refresh(user)
    return issue_tokens(db, user)


def verify_state(state: str, nonce: str) -> None:
    """Validate the signed OAuth `state` JWT and that it was issued for this browser's nonce."""
    payload = decode_token(state, OAUTH_STATE)
    expected = payload.get("nonce")
    if not isinstance(expected, str) or not hmac.compare_digest(
        expected.encode("utf-8"), nonce.encode("utf-8")
    ):
        raise AppException("Invalid OAuth state", code="invalid_state", status_code=400)
