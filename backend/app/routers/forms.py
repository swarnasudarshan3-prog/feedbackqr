"""Forms and QR sharing endpoints (see PRPs/api-contract.md)."""

import logging
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Response
from fastapi import status as http_status
from sqlalchemy.orm import Session

from app.dependencies import IdPath, get_current_user, get_db
from app.models import FormStatus, User
from app.schemas.form import FormCreate, FormOut, Paginated, StatusUpdate
from app.services import form_service, qr_service

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/forms", tags=["forms"])

DbSession = Annotated[Session, Depends(get_db)]
CurrentUser = Annotated[User, Depends(get_current_user)]


@router.get("", response_model=Paginated[FormOut])
def list_forms(
    db: DbSession,
    user: CurrentUser,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 20,
    status_filter: Annotated[FormStatus | None, Query(alias="status")] = None,
) -> Paginated[FormOut]:
    return form_service.list_forms(db, user.id, page, page_size, status_filter)


@router.post("", response_model=FormOut, status_code=http_status.HTTP_201_CREATED)
def create_form(data: FormCreate, db: DbSession, user: CurrentUser) -> FormOut:
    return form_service.create_form(db, user.id, data)


@router.get("/{form_id}", response_model=FormOut)
def get_form(form_id: IdPath, db: DbSession, user: CurrentUser) -> FormOut:
    return form_service.get_form(db, form_id, user.id)


@router.put("/{form_id}", response_model=FormOut)
def update_form(form_id: IdPath, data: FormCreate, db: DbSession, user: CurrentUser) -> FormOut:
    return form_service.update_form(db, form_id, user.id, data)


@router.delete("/{form_id}", status_code=http_status.HTTP_204_NO_CONTENT)
def delete_form(form_id: IdPath, db: DbSession, user: CurrentUser) -> Response:
    form_service.delete_form(db, form_id, user.id)
    return Response(status_code=http_status.HTTP_204_NO_CONTENT)


@router.patch("/{form_id}/status", response_model=FormOut)
def update_status(form_id: IdPath, data: StatusUpdate, db: DbSession, user: CurrentUser) -> FormOut:
    return form_service.set_status(db, form_id, user.id, data.status)


@router.get(
    "/{form_id}/qr",
    response_class=Response,
    responses={
        200: {
            "content": {"image/png": {}, "image/svg+xml": {}},
            "description": "QR code image",
        }
    },
)
def get_qr(
    form_id: IdPath,
    db: DbSession,
    user: CurrentUser,
    fmt: Annotated[Literal["png", "svg"], Query(alias="format")] = "png",
    size: Annotated[int, Query(ge=128, le=1024)] = 512,
) -> Response:
    """QR code (owner only) that encodes the public form URL."""
    form = form_service.get_owned_form(db, form_id, user.id)
    content, media_type = qr_service.render_qr(form_service.public_form_url(form.slug), fmt, size)
    return Response(
        content=content,
        media_type=media_type,
        headers={"Cache-Control": "private, max-age=60"},
    )
