import uuid
from datetime import datetime, timezone
from typing import Annotated, Literal

from pydantic import AliasChoices, StrictBool, AfterValidator, BaseModel, Field
from app.schemas.validation import Name, Timezone, Color, PatchModel

from app.models.enums import Language, Plan


TrialEnd = Annotated[datetime, AfterValidator(
    lambda dt: dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
)]
SubscriptionStatus = Literal["trial", "active", "expired"]


class DigestSettings(BaseModel):
    digest_enabled: bool = False
    digest_chat_id: str | None = Field(default=None, pattern=r"^-?[1-9][0-9]{0,18}$")
    digest_time: str = Field(default="18:00", pattern=r"^([01][0-9]|2[0-3]):[0-5][0-9]$")


class OrganizationCreate(BaseModel):
    name: Name
    slug: str | None = None
    template: Literal["blank", "clinic", "service_center"] = "blank"
    timezone: Timezone = "Asia/Almaty"
    default_language: Language = Language.ru
    logo_url: str | None = None
    brand_color: Color | None = None
    plan: Plan = Plan.trial
    subscription_status: SubscriptionStatus = "trial"
    hr_enabled: bool | None = None
    trial_ends_at: TrialEnd | None = None
    one_ticket_per_org: bool = False


class OrganizationUpdate(PatchModel):
    nullable_fields = frozenset({"logo_url", "brand_color", "trial_ends_at", "subscription_ends_at",
                                 "limit_overrides", "feature_overrides"})
    subscription_ends_at: TrialEnd | None = None
    limit_overrides: dict[Literal["max_queues", "max_operators", "max_cabinets", "max_tv_screens"],
                          Annotated[int, Field(strict=True, ge=-1)] | None] | None = None
    feature_overrides: dict[Literal["custom_branding", "kiosk", "advanced_analytics", "telegram_digest", "qr_poster", "tv_voice_studio", "online_booking"],
                            StrictBool | None] | None = None
    name: Name | None = None
    slug: str | None = None
    timezone: Timezone | None = None
    default_language: Language = Field(default=Language.ru, validation_alias=AliasChoices("default_language", "locale"))
    logo_url: str | None = None
    brand_color: Color | None = None
    plan: Plan | None = None
    subscription_status: SubscriptionStatus | None = None
    trial_ends_at: TrialEnd | None = None
    one_ticket_per_org: bool | None = None
    is_active: bool | None = None
    hr_enabled: bool | None = None
    video_large_upload_enabled: bool | None = None


class OrganizationSelfUpdate(PatchModel):
    nullable_fields = frozenset({"logo_url", "brand_color"})
    """Fields an org_admin may change about their own organization."""

    model_config = {"extra": "forbid"}

    name: Name | None = None
    logo_url: str | None = None
    brand_color: Color | None = None
    default_language: Language | None = None
    timezone: Timezone | None = None
    one_ticket_per_org: bool | None = None


class OrganizationOut(BaseModel):
    custom_branding: bool
    id: uuid.UUID
    name: str
    slug: str
    timezone: str
    default_language: Language
    logo_url: str | None
    brand_color: str | None
    plan: Plan
    subscription_status: SubscriptionStatus
    subscription_ends_at: datetime | None
    trial_ends_at: datetime | None
    one_ticket_per_org: bool
    is_active: bool
    deleted_at: datetime | None = None
    video_large_upload_enabled: bool
    hr_enabled: bool = False

    model_config = {"from_attributes": True}
