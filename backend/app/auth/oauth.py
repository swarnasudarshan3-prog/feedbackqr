"""Google OAuth 2.0 (authorization code flow) helpers."""

import logging
from dataclasses import dataclass
from urllib.parse import urlencode

import httpx

from app.auth.jwt import create_oauth_state_token
from app.config import settings
from app.exceptions import AppException

logger = logging.getLogger(__name__)

GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo"
_TIMEOUT = httpx.Timeout(10.0)


@dataclass(frozen=True)
class GoogleProfile:
    google_id: str
    email: str
    email_verified: bool
    full_name: str | None
    avatar_url: str | None


def redirect_uri() -> str:
    return f"{settings.FRONTEND_URL.rstrip('/')}/auth/callback"


def ensure_configured() -> None:
    if not settings.google_oauth_configured:
        raise AppException(
            "Google sign-in is not configured", code="oauth_not_configured", status_code=503
        )


def build_authorization_url(nonce: str, code_challenge: str) -> str:
    """Return the Google consent URL: signed `state` JWT bound to `nonce`, plus PKCE (S256)."""
    ensure_configured()
    params = {
        "client_id": settings.GOOGLE_CLIENT_ID,
        "redirect_uri": redirect_uri(),
        "response_type": "code",
        "scope": "openid email profile",
        "state": create_oauth_state_token(nonce),
        "code_challenge": code_challenge,
        "code_challenge_method": "S256",
        "access_type": "online",
        "prompt": "select_account",
    }
    return f"{GOOGLE_AUTH_URL}?{urlencode(params)}"


def _failure() -> AppException:
    return AppException("Google sign-in failed", code="oauth_failed", status_code=502)


async def fetch_profile(code: str, code_verifier: str) -> GoogleProfile:
    """Exchange the authorization code and fetch the user's profile.

    Upstream error details are logged (without secrets/tokens) but never returned.
    """
    ensure_configured()
    try:
        async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
            token_resp = await client.post(
                GOOGLE_TOKEN_URL,
                data={
                    "code": code,
                    "client_id": settings.GOOGLE_CLIENT_ID,
                    "client_secret": settings.GOOGLE_CLIENT_SECRET,
                    "redirect_uri": redirect_uri(),
                    "code_verifier": code_verifier,
                    "grant_type": "authorization_code",
                },
            )
            if token_resp.status_code != 200:
                logger.warning("Google token exchange failed: status=%s", token_resp.status_code)
                raise AppException(
                    "Invalid or expired Google authorization code",
                    code="oauth_invalid_code",
                    status_code=400,
                )
            access_token = token_resp.json().get("access_token")
            if not isinstance(access_token, str) or not access_token:
                logger.warning("Google token response had no access_token")
                raise _failure()
            info_resp = await client.get(
                GOOGLE_USERINFO_URL, headers={"Authorization": f"Bearer {access_token}"}
            )
            if info_resp.status_code != 200:
                logger.warning("Google userinfo failed: status=%s", info_resp.status_code)
                raise _failure()
            info = info_resp.json()
    except httpx.HTTPError as exc:
        logger.warning("Google request error: %s", type(exc).__name__)
        raise _failure() from None
    except ValueError:
        logger.warning("Google returned a non-JSON response")
        raise _failure() from None

    sub = info.get("sub")
    email = info.get("email")
    if not isinstance(sub, str) or not isinstance(email, str) or not email:
        logger.warning("Google userinfo missing sub/email")
        raise _failure()
    name = info.get("name")
    picture = info.get("picture")
    return GoogleProfile(
        google_id=sub,
        email=email.strip().lower(),
        email_verified=info.get("email_verified") is True,
        full_name=name if isinstance(name, str) and name else None,
        avatar_url=picture if isinstance(picture, str) and picture else None,
    )
