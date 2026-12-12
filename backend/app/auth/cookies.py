"""The refresh-token cookie: name, flags and (un)setting live here and nowhere else."""

from fastapi import Response

from app.config import settings

REFRESH_COOKIE_NAME = "refresh_token"
# Scoped to the auth routes so the cookie is not sent with every API call.
REFRESH_COOKIE_PATH = "/api/v1/auth"


def set_refresh_cookie(response: Response, token: str) -> None:
    """Attach the refresh token as an httpOnly, SameSite=Strict cookie."""
    response.set_cookie(
        key=REFRESH_COOKIE_NAME,
        value=token,
        max_age=settings.REFRESH_TOKEN_EXPIRE_DAYS * 24 * 60 * 60,
        path=REFRESH_COOKIE_PATH,
        secure=settings.refresh_cookie_secure,
        httponly=True,
        samesite="strict",
    )


def clear_refresh_cookie(response: Response) -> None:
    """Expire the refresh cookie (same Path/flags so the browser matches and removes it)."""
    response.set_cookie(
        key=REFRESH_COOKIE_NAME,
        value="",
        max_age=0,
        expires=0,
        path=REFRESH_COOKIE_PATH,
        secure=settings.refresh_cookie_secure,
        httponly=True,
        samesite="strict",
    )
