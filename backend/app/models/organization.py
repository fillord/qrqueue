from datetime import date, datetime

from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy import Date, Boolean, false, DateTime, Enum, Float, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, UUIDPkMixin
from app.models.enums import Language, Plan


class Organization(UUIDPkMixin, Base):
    __tablename__ = "organizations"

    @property
    def custom_branding(self) -> bool:
        from app.plans import get_effective_entitlements
        return get_effective_entitlements(self).custom_branding

    @property
    def public_brand(self):
        enabled = self.custom_branding
        return {"brand_color": self.brand_color if enabled else None, "logo_url": self.logo_url if enabled else None}

    name: Mapped[str] = mapped_column(Text, nullable=False)
    slug: Mapped[str] = mapped_column(String(255), unique=True, nullable=False)
    timezone: Mapped[str] = mapped_column(Text, nullable=False, default="Asia/Almaty")
    default_language: Mapped[Language] = mapped_column(
        Enum(Language, name="language", values_callable=lambda e: [i.value for i in e]),
        nullable=False,
    )
    logo_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    brand_color: Mapped[str | None] = mapped_column(Text, nullable=True)
    plan: Mapped[Plan] = mapped_column(
        Enum(Plan, name="plan", values_callable=lambda e: [i.value for i in e]),
        nullable=False,
    )
    limit_overrides: Mapped[dict | None] = mapped_column(JSONB(none_as_null=True))
    feature_overrides: Mapped[dict | None] = mapped_column(JSONB(none_as_null=True))
    subscription_ends_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    subscription_status: Mapped[str] = mapped_column(String(10), server_default="active", default="active")
    digest_enabled: Mapped[bool] = mapped_column(Boolean, server_default=false(), default=False)
    digest_chat_id: Mapped[str | None] = mapped_column(String(32))
    digest_time: Mapped[str] = mapped_column(String(5), server_default="18:00", default="18:00")
    digest_last_sent_date: Mapped[date | None] = mapped_column(Date)
    trial_ends_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    one_ticket_per_org: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    video_large_upload_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    hr_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=false(), default=False)
    attendance_enrollment_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    attendance_enrollment_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    attendance_enrollment_on_kiosk: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    attendance_geo_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    attendance_geo_latitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    attendance_geo_longitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    attendance_geo_radius_m: Mapped[int | None] = mapped_column(Integer, nullable=True)
