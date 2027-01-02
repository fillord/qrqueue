from datetime import datetime
from uuid import UUID

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, UUIDPkMixin


class Booking(UUIDPkMixin, Base):
    __tablename__ = "bookings"
    __table_args__ = (
        Index("ix_bookings_queue_slot_status", "queue_id", "slot_start", "status"),
        Index("ix_bookings_org_slot", "organization_id", "slot_start"),
        CheckConstraint("status IN ('confirmed','checked_in','cancelled','expired')", name="booking_status"),
    )
    organization_id: Mapped[UUID] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"))
    queue_id: Mapped[UUID] = mapped_column(ForeignKey("queues.id", ondelete="CASCADE"))
    booking_code: Mapped[str] = mapped_column(String(16))
    access_token: Mapped[str] = mapped_column(String(64))  # Only the digest of the bearer token.
    slot_start: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    slot_end: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    consent_accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    visitor_name: Mapped[str] = mapped_column(String(120))
    visitor_phone: Mapped[str | None] = mapped_column(String(32))
    note: Mapped[str | None] = mapped_column(String(240))
    status: Mapped[str] = mapped_column(String(24), default="confirmed")
    ticket_id: Mapped[UUID | None] = mapped_column(ForeignKey("tickets.id", ondelete="SET NULL"))
    checked_in_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
