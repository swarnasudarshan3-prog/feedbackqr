"""Shared FastAPI dependencies."""

from typing import Annotated
from urllib.parse import urlsplit

from fastapi import Depends, Path, Request
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy.orm import Session

from app.auth.jwt import ACCESS, decode_token, get_subject_id
from app.config import settings
from app.database import get_db
from app.exceptions import ForbiddenError, UnauthorizedError
from app.models import User

__all__ = ["get_db", "get_current_user", "oauth2_scheme", "IdPath", "require_csrf_protection"]

# Path ids must fit a 32-bit signed integer column; anything else is a 422, never a DB error.
IdPath = Annotated[int, Path(ge=1, le=2_147_483_647)]

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/v1/auth/login", auto_error=False)


def get_current_user(
    token: str | None = Depends(oauth2_scheme),
    db: Session = Depends(get_db),
) -> User:
    """Return the authenticated User ORM object.

    Raises UnauthorizedError (401) if the token is missing/invalid/expired, is not an
    access token, or the user does not exist or is inactive.
    """
    if not token:
        raise UnauthorizedError("Not authenticated")
    payload = decode_token(token, ACCESS)
    user = db.get(User, get_subject_id(payload))
    if user is None or not user.is_active:
        raise UnauthorizedError("Invalid or inactive user")
    return user


CSRF_HEADER = "X-Requested-With"
CSRF_HEADER_VALUE = "FeedbackQR"
_DEFAULT_PORTS = {"http": 80, "https": 443}


def _normalize_origin(value: str) -> str | None:
    """Reduce a URL/Origin to `scheme://host:port` (lowercase, default ports, no path)."""
    try:
        parts = urlsplit(value.strip())
        scheme = parts.scheme.lower()
        host = (parts.hostname or "").lower()
        port = parts.port or _DEFAULT_PORTS.get(scheme)
    except ValueError:
        return None
    if scheme not in _DEFAULT_PORTS or not host:
        return None
    return f"{scheme}://{host}:{port}"


def _allowed_origins() -> set[str]:
    candidates = [*settings.ALLOWED_ORIGINS, settings.FRONTEND_URL]
    return {n for n in (_normalize_origin(c) for c in candidates) if n is not None}


def require_csrf_protection(request: Request) -> None:
    """CSRF defence for cookie-authenticated endpoints (/auth/refresh, /auth/logout).

    A cross-site form or simple fetch cannot set a custom header without a CORS preflight, which
    only allowed origins pass; the Origin check additionally rejects foreign browsers' requests.
    """
    if request.headers.get(CSRF_HEADER) != CSRF_HEADER_VALUE:
        raise ForbiddenError("Request rejected", code="csrf_failed")
    origin = request.headers.get("origin")
    if origin is not None and _normalize_origin(origin) not in _allowed_origins():
        raise ForbiddenError("Request rejected", code="csrf_failed")
