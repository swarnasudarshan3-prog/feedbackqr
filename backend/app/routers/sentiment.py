"""Sentiment endpoints (see PRPs/api-contract.md, "Sentiment").

Both endpoints can cost money (model calls), so they are rate limited and quota-capped.
"""

from fastapi import APIRouter, BackgroundTasks, Depends, Request, status
from sqlalchemy.orm import Session

from app.dependencies import IdPath, get_current_user, get_db
from app.models import User
from app.rate_limit import limiter
from app.schemas.response import ResponseOut
from app.schemas.sentiment import AnalyzePendingOut
from app.services import sentiment_service

router = APIRouter()


@router.post("/responses/{response_id}/analyze", response_model=ResponseOut, tags=["sentiment"])
@limiter.limit("30/minute")
def analyze_response(
    request: Request,
    response_id: IdPath,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> ResponseOut:
    return sentiment_service.analyze_owned_response(db, response_id, user.id)


@router.post(
    "/forms/{form_id}/analyze-pending",
    response_model=AnalyzePendingOut,
    status_code=status.HTTP_202_ACCEPTED,
    tags=["sentiment"],
)
@limiter.limit("30/minute")
def analyze_pending(
    request: Request,
    form_id: IdPath,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> AnalyzePendingOut:
    user_id = user.id  # read now: queue_pending ends the transaction, which expires `user`
    result, ids = sentiment_service.queue_pending(db, form_id, user_id)
    if ids:
        background_tasks.add_task(sentiment_service.analyze_pending_task, form_id, ids, user_id)
    return result
