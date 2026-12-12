"""Auth router: register, login, refresh, logout, me, Google OAuth."""

from fastapi import APIRouter, BackgroundTasks, Cookie, Depends, Query, Request, Response, status
from fastapi.responses import JSONResponse
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy.orm import Session

from app.auth import oauth
from app.auth.cookies import REFRESH_COOKIE_NAME, clear_refresh_cookie, set_refresh_cookie
from app.config import settings
from app.dependencies import get_current_user, get_db, require_csrf_protection
from app.exceptions import UnauthorizedError, error_response
from app.models import User
from app.rate_limit import limiter
from app.schemas.auth import (
    ForgotPasswordOut,
    ForgotPasswordRequest,
    GoogleUrlOut,
    RegisterRequest,
    ResetPasswordRequest,
    Token,
)
from app.schemas.user import UserOut
from app.services import auth_service, email_service, password_reset_service

router = APIRouter(prefix="/auth", tags=["auth"])

# A grace-window rejection means a sibling tab just rotated the cookie: keep the new one.
_KEEP_COOKIE_CODES = frozenset({"refresh_token_rotated"})


def _token_response(response: Response, pair: auth_service.TokenPair) -> Token:
    """Body carries only the access token; the refresh token goes out as a cookie."""
    set_refresh_cookie(response, pair.refresh_token)
    return Token(access_token=pair.access_token)


@router.post("/register", response_model=UserOut, status_code=status.HTTP_201_CREATED)
@limiter.limit("10/minute")
def register(request: Request, body: RegisterRequest, db: Session = Depends(get_db)) -> User:
    return auth_service.register_user(db, body.email, body.password, body.full_name)


@router.post("/login", response_model=Token)
@limiter.limit("10/minute")
def login(
    request: Request,
    response: Response,
    form: OAuth2PasswordRequestForm = Depends(),
    db: Session = Depends(get_db),
) -> Token:
    return _token_response(response, auth_service.authenticate(db, form.username, form.password))


@router.post("/refresh", response_model=Token, dependencies=[Depends(require_csrf_protection)])
def refresh(
    response: Response,
    refresh_token: str | None = Cookie(default=None, alias=REFRESH_COOKIE_NAME),
    db: Session = Depends(get_db),
) -> Token | JSONResponse:
    try:
        if not refresh_token:
            raise UnauthorizedError("Invalid refresh token", code="invalid_token")
        return _token_response(response, auth_service.refresh_tokens(db, refresh_token))
    except UnauthorizedError as exc:
        # Raised exceptions would lose the Set-Cookie header, so build the 401 here.
        error = error_response(
            exc.status_code, exc.code, exc.message, {"WWW-Authenticate": "Bearer"}
        )
        if exc.code not in _KEEP_COOKIE_CODES:
            clear_refresh_cookie(error)
        return error


@router.post(
    "/logout",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(require_csrf_protection)],
)
def logout(
    refresh_token: str | None = Cookie(default=None, alias=REFRESH_COOKIE_NAME),
    db: Session = Depends(get_db),
) -> Response:
    if refresh_token:
        auth_service.logout(db, refresh_token)
    result = Response(status_code=status.HTTP_204_NO_CONTENT)
    clear_refresh_cookie(result)
    return result


FORGOT_PASSWORD_MESSAGE = (
    "If an account exists for that email, we've sent a reset link. It expires in "
    f"{settings.PASSWORD_RESET_EXPIRE_MINUTES} minutes."
)


@router.post(
    "/forgot-password", response_model=ForgotPasswordOut, status_code=status.HTTP_202_ACCEPTED
)
@limiter.limit("5/minute")
def forgot_password(
    request: Request,
    body: ForgotPasswordRequest,
    background: BackgroundTasks,
    db: Session = Depends(get_db),
) -> ForgotPasswordOut:
    """Always the same answer, whether or not the account exists; the email goes out afterwards."""
    issued = password_reset_service.request_reset(db, body.email)
    if issued is not None:
        address, token = issued
        background.add_task(
            email_service.send_password_reset_email,
            address,
            password_reset_service.build_reset_link(token),
        )
    return ForgotPasswordOut(message=FORGOT_PASSWORD_MESSAGE)


@router.post("/reset-password", status_code=status.HTTP_204_NO_CONTENT)
@limiter.limit("10/minute")
def reset_password(
    request: Request, body: ResetPasswordRequest, db: Session = Depends(get_db)
) -> Response:
    password_reset_service.reset_password(db, body.token, body.password)
    result = Response(status_code=status.HTTP_204_NO_CONTENT)
    # A browser holding an old session cookie must not keep it after the reset.
    clear_refresh_cookie(result)
    return result


@router.get("/me", response_model=UserOut)
def me(current_user: User = Depends(get_current_user)) -> User:
    return current_user


_NONCE_PATTERN = r"^[A-Za-z0-9_-]{32,128}$"
_CHALLENGE_PATTERN = r"^[A-Za-z0-9_-]{43,128}$"
_VERIFIER_PATTERN = r"^[A-Za-z0-9._~-]{43,128}$"


@router.get("/google", response_model=GoogleUrlOut)
def google_login_url(
    nonce: str = Query(pattern=_NONCE_PATTERN),
    code_challenge: str = Query(pattern=_CHALLENGE_PATTERN),
) -> GoogleUrlOut:
    return GoogleUrlOut(url=oauth.build_authorization_url(nonce, code_challenge))


@router.get("/google/callback", response_model=Token)
async def google_callback(
    response: Response,
    code: str = Query(min_length=1, max_length=2048),
    state: str = Query(min_length=1, max_length=4096),
    nonce: str = Query(pattern=_NONCE_PATTERN),
    code_verifier: str = Query(pattern=_VERIFIER_PATTERN),
    db: Session = Depends(get_db),
) -> Token:
    oauth.ensure_configured()
    auth_service.verify_state(state, nonce)
    profile = await oauth.fetch_profile(code, code_verifier)
    return _token_response(response, auth_service.google_login(db, profile))
