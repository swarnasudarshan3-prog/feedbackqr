"""Application exceptions and JSON error handlers.

All errors are returned as {"error": {"code": str, "message": str}}.
"""

import logging

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

logger = logging.getLogger(__name__)


class AppException(Exception):
    """Base application error."""

    def __init__(
        self, message: str, code: str = "app_error", status_code: int = 400
    ) -> None:
        super().__init__(message)
        self.message = message
        self.code = code
        self.status_code = status_code


class NotFoundError(AppException):
    def __init__(self, message: str = "Resource not found", code: str = "not_found") -> None:
        super().__init__(message, code, 404)


class ConflictError(AppException):
    def __init__(self, message: str = "Resource already exists", code: str = "conflict") -> None:
        super().__init__(message, code, 409)


class UnauthorizedError(AppException):
    def __init__(self, message: str = "Not authenticated", code: str = "unauthorized") -> None:
        super().__init__(message, code, 401)


class ForbiddenError(AppException):
    def __init__(self, message: str = "Forbidden", code: str = "forbidden") -> None:
        super().__init__(message, code, 403)


def _error_response(
    status_code: int, code: str, message: str, headers: dict[str, str] | None = None
) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content={"error": {"code": code, "message": message}},
        headers=headers,
    )


error_response = _error_response  # public alias for routers that build their own error responses


async def _app_exception_handler(_: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, AppException)
    headers = {"WWW-Authenticate": "Bearer"} if exc.status_code == 401 else None
    return _error_response(exc.status_code, exc.code, exc.message, headers)


async def _http_exception_handler(_: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, StarletteHTTPException)
    return _error_response(
        exc.status_code, f"http_{exc.status_code}", str(exc.detail), dict(exc.headers or {})
    )


async def _validation_exception_handler(_: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, RequestValidationError)
    parts = [
        f"{'.'.join(str(p) for p in err['loc'] if p != 'body')}: {err['msg']}"
        for err in exc.errors()
    ]
    return _error_response(422, "validation_error", "; ".join(parts) or "Invalid request")


_DEFAULT_RETRY_AFTER_SECONDS = 60


def _retry_after_seconds(exc: Exception) -> int:
    """Length of the exceeded limit's window (an upper bound on the wait); 60 if unknown."""
    item = getattr(getattr(exc, "limit", None), "limit", None)
    get_expiry = getattr(item, "get_expiry", None)
    if callable(get_expiry):
        try:
            return max(1, int(get_expiry()))
        except (TypeError, ValueError):
            pass
    return _DEFAULT_RETRY_AFTER_SECONDS


async def rate_limit_handler(_: Request, exc: Exception) -> JSONResponse:
    """slowapi RateLimitExceeded -> 429 in the standard error shape.

    The message is user-facing and generic: slowapi's own text ("429: 10 per 1 minute") exposes
    the internal limit and is not shown to clients. `Retry-After` carries the wait in seconds.
    """
    return _error_response(
        429,
        "rate_limited",
        "Too many requests. Please wait a moment and try again.",
        {"Retry-After": str(_retry_after_seconds(exc))},
    )


async def _unhandled_exception_handler(_: Request, exc: Exception) -> JSONResponse:
    logger.exception("Unhandled error", exc_info=exc)
    return _error_response(500, "internal_error", "Internal server error")


def register_exception_handlers(app: FastAPI) -> None:
    """Attach JSON error handlers to the app."""
    app.add_exception_handler(AppException, _app_exception_handler)
    app.add_exception_handler(StarletteHTTPException, _http_exception_handler)
    app.add_exception_handler(RequestValidationError, _validation_exception_handler)
    app.add_exception_handler(Exception, _unhandled_exception_handler)
