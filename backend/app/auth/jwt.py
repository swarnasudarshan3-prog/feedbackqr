"""JWT creation/decoding, password hashing and token hashing helpers."""

import hashlib
import logging
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import jwt
from pwdlib import PasswordHash
from pwdlib.exceptions import PwdlibError

from app.config import settings
from app.exceptions import UnauthorizedError

logger = logging.getLogger(__name__)

ACCESS = "access"
REFRESH = "refresh"
OAUTH_STATE = "oauth_state"
OAUTH_STATE_EXPIRE_MINUTES = 10

# Algorithm is fixed in code (never read from the token header or from settings) so an attacker
# cannot downgrade to `none` or confuse HS/RS key types.
JWT_ALGORITHM = "HS256"
JWT_ISSUER = "feedbackqr"
JWT_AUDIENCE = "feedbackqr-api"
_REQUIRED_CLAIMS = ["exp", "iat", "sub"]

# Argon2id with the library's recommended defaults (production). Tests swap in cheap parameters.
_hasher = PasswordHash.recommended()
# Used to burn comparable CPU time when the account does not exist (timing side channel).
_DUMMY_HASH = _hasher.hash("not-a-real-password")


def hash_password(password: str) -> str:
    """Return an Argon2id hash of the password."""
    return _hasher.hash(password)


def verify_password(plain: str, hashed: str | None) -> bool:
    """Check a password. Never raises.

    A missing hash (Google-only account) never matches but still does comparable work; a hash
    that is not a valid Argon2 hash (e.g. a legacy bcrypt hash) never matches either.
    """
    try:
        if not hashed:
            _hasher.verify(plain, _DUMMY_HASH)
            return False
        return bool(_hasher.verify(plain, hashed))
    except (PwdlibError, ValueError):
        return False


def hash_token(token: str) -> str:
    """SHA-256 hex digest; only this is stored for refresh tokens."""
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _encode(
    claims: dict[str, Any], token_type: str, expires_delta: timedelta
) -> tuple[str, datetime]:
    now = datetime.now(UTC)
    expires = now + expires_delta
    payload = {
        **claims,
        "type": token_type,
        "iat": now,
        "exp": expires,
        "iss": JWT_ISSUER,
        "aud": JWT_AUDIENCE,
    }
    token: str = jwt.encode(payload, settings.SECRET_KEY, algorithm=JWT_ALGORITHM)
    return token, expires


def create_access_token(user_id: int) -> str:
    token, _ = _encode(
        {"sub": str(user_id)}, ACCESS, timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    )
    return token


def create_refresh_token(user_id: int) -> tuple[str, datetime]:
    """Return (token, expires_at). The token carries a unique jti."""
    return _encode(
        {"sub": str(user_id), "jti": uuid.uuid4().hex},
        REFRESH,
        timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS),
    )


def create_oauth_state_token(nonce: str) -> str:
    """Signed OAuth `state`; binds the browser-held `nonce` to this authorization request."""
    token, _ = _encode(
        {"sub": "google-oauth", "nonce": nonce, "jti": uuid.uuid4().hex},
        OAUTH_STATE,
        timedelta(minutes=OAUTH_STATE_EXPIRE_MINUTES),
    )
    return token


def decode_token(token: str, expected_type: str) -> dict[str, Any]:
    """Verify signature/expiry and the `type` claim; raise UnauthorizedError otherwise."""
    try:
        payload: dict[str, Any] = jwt.decode(
            token,
            settings.SECRET_KEY,
            algorithms=[JWT_ALGORITHM],
            audience=JWT_AUDIENCE,
            issuer=JWT_ISSUER,
            options={"require": _REQUIRED_CLAIMS},
        )
    except jwt.InvalidTokenError:  # includes ExpiredSignatureError
        raise UnauthorizedError("Invalid or expired token") from None
    if payload.get("type") != expected_type:
        raise UnauthorizedError("Invalid token type")
    return payload


def get_subject_id(payload: dict[str, Any]) -> int:
    """Extract the integer user id from the `sub` claim."""
    try:
        return int(payload["sub"])
    except (KeyError, TypeError, ValueError):
        raise UnauthorizedError("Invalid token") from None
