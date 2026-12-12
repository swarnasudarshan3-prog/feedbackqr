"""Analytics endpoints (dashboard overview and per-form analytics)."""

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.dependencies import IdPath, get_current_user, get_db
from app.models import User
from app.schemas.analytics import FormAnalytics, Overview
from app.services import analytics_service

router = APIRouter()


@router.get("/analytics/overview", response_model=Overview, tags=["analytics"])
def analytics_overview(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> Overview:
    return analytics_service.get_overview(db, user.id)


@router.get("/forms/{form_id}/analytics", response_model=FormAnalytics, tags=["analytics"])
def form_analytics(
    form_id: IdPath,
    days: int = Query(30, ge=1, le=365),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> FormAnalytics:
    return analytics_service.get_form_analytics(db, form_id, user.id, days)
