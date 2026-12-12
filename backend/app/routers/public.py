"""Public (unauthenticated) endpoints: show a published form and accept submissions."""

from collections.abc import Callable, Coroutine
from typing import Any

from fastapi import APIRouter, BackgroundTasks, Depends, Request, status
from fastapi.responses import Response as HttpResponse
from fastapi.routing import APIRoute
from sqlalchemy.orm import Session

from app.dependencies import get_db
from app.exceptions import AppException
from app.rate_limit import limiter
from app.schemas.response import PublicFormOut, SubmitRequest, SubmitResult
from app.services import response_service, sentiment_service

MAX_BODY_BYTES = 32 * 1024  # public submissions are tiny; anything bigger is abuse
PER_FORM_LIMIT = "120/hour"


class PayloadTooLargeError(AppException):
    def __init__(self) -> None:
        super().__init__("Request body is too large", "payload_too_large", 413)


class BodyLimitRoute(APIRoute):
    """Reject oversized request bodies BEFORE FastAPI parses them.

    Checks Content-Length first (no body is read); when the header is absent (chunked upload)
    the body is streamed with a hard cap and then replayed to the normal handler.
    """

    def get_route_handler(self) -> Callable[[Request], Coroutine[Any, Any, HttpResponse]]:
        original = super().get_route_handler()

        async def handler(request: Request) -> HttpResponse:
            declared = request.headers.get("content-length")
            if declared is not None and declared.isdigit() and int(declared) > MAX_BODY_BYTES:
                raise PayloadTooLargeError()
            if declared is None:
                body = bytearray()
                async for chunk in request.stream():
                    body.extend(chunk)
                    if len(body) > MAX_BODY_BYTES:
                        raise PayloadTooLargeError()
                data = bytes(body)
                consumed = False

                async def replay() -> dict[str, Any]:
                    nonlocal consumed
                    if consumed:
                        return {"type": "http.disconnect"}
                    consumed = True
                    return {"type": "http.request", "body": data, "more_body": False}

                request = Request(request.scope, replay)
            return await original(request)

        return handler


def _slug_key(request: Request) -> str:
    """Rate-limit bucket per form (slug), independent of the caller's IP."""
    return f"form:{request.path_params.get('slug', '')}"


router = APIRouter(route_class=BodyLimitRoute)


@router.get("/public/forms/{slug}", response_model=PublicFormOut, tags=["public"])
def get_public_form(slug: str, db: Session = Depends(get_db)) -> PublicFormOut:
    form = response_service.get_public_form(db, slug)
    return PublicFormOut.model_validate(
        {
            "title": form.title,
            "description": form.description,
            "slug": form.slug,
            "ai_analysis_enabled": form.ai_analysis_enabled,
            "questions": form.questions,
        },
        from_attributes=True,
    )


@router.post(
    "/public/forms/{slug}/responses",
    response_model=SubmitResult,
    status_code=status.HTTP_201_CREATED,
    tags=["public"],
)
@limiter.limit("10/minute")  # per IP
@limiter.limit(PER_FORM_LIMIT, key_func=_slug_key)  # per form, all callers (honeypot hits count)
def submit_response(
    request: Request,
    slug: str,
    payload: SubmitRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
) -> SubmitResult:
    response_id, stored = response_service.submit_response(db, slug, payload)
    if stored:
        # Scheduled only after the commit inside the service.
        background_tasks.add_task(sentiment_service.analyze_response_task, response_id)
    return SubmitResult(id=response_id)
