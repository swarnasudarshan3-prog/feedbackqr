"""Per-owner daily counter of model (sentiment) calls, used to cap paid-API cost."""
from datetime import date

from sqlalchemy import Date, ForeignKey, Integer, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class AnalysisUsage(Base):
    __tablename__ = "analysis_usage"
    __table_args__ = (UniqueConstraint("user_id", "day", name="uq_analysis_usage_user_day"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    day: Mapped[date] = mapped_column(Date, nullable=False)
    calls: Mapped[int] = mapped_column(Integer, default=0, server_default="0", nullable=False)
