"""Form model."""
import enum
from typing import TYPE_CHECKING

from sqlalchemy import Boolean, Enum, ForeignKey, Index, Integer, String, Text, true
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base
from app.models.base import TimestampMixin

if TYPE_CHECKING:
    from app.models.question import Question
    from app.models.response import Response
    from app.models.user import User


class FormStatus(str, enum.Enum):
    draft = "draft"
    published = "published"
    closed = "closed"


class Form(Base, TimestampMixin):
    __tablename__ = "forms"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    owner_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    slug: Mapped[str] = mapped_column(String(100), unique=True, index=True, nullable=False)
    status: Mapped[FormStatus] = mapped_column(
        Enum(FormStatus, name="form_status"),
        default=FormStatus.draft,
        server_default=FormStatus.draft.value,
        nullable=False,
    )
    # Per-form switch: when False, customer text is never sent to the AI model.
    ai_analysis_enabled: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default=true(), nullable=False
    )

    owner: Mapped["User"] = relationship("User", back_populates="forms")
    questions: Mapped[list["Question"]] = relationship(
        "Question",
        back_populates="form",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="Question.position",
    )
    responses: Mapped[list["Response"]] = relationship(
        "Response", back_populates="form", cascade="all, delete-orphan", passive_deletes=True
    )

    __table_args__ = (Index("ix_forms_owner_id_status", "owner_id", "status"),)
