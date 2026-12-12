"""Owner endpoints for viewing and deleting collected responses."""

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.orm import Session

from app.dependencies import IdPath, get_current_user, get_db
from app.models import User
from app.schemas.response import ResponseOut, ResponsePage
from app.services import response_service
from app.services.response_service import SentimentFilter

router = APIRouter()


@router.get("/forms/{form_id}/responses", response_model=ResponsePage, tags=["responses"])
def list_form_responses(
    form_id: IdPath,
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    sentiment: SentimentFilter | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> ResponsePage:
    return response_service.list_responses(db, form_id, user.id, page, page_size, sentiment)


@router.get("/responses/{response_id}", response_model=ResponseOut, tags=["responses"])
def get_response(
    response_id: IdPath,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> ResponseOut:
    response = response_service.get_owned_response(db, response_id, user.id)
    return response_service.to_response_out(response)


@router.delete(
    "/responses/{response_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
    tags=["responses"],
)
def delete_response(
    response_id: IdPath,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> Response:
    response_service.delete_response(db, response_id, user.id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
