"""Resource counts include disabled records but exclude archived ones."""
from dataclasses import dataclass, replace
from math import ceil

from fastapi import HTTPException
from sqlalchemy import func, select

from app.clock import utcnow
from app.models.cabinet import Cabinet
from app.models.enums import Plan, UserRole
from app.models.organization import Organization
from app.models.queue import Queue
from app.models.tv_screen import TVScreen
from app.models.user import User


@dataclass(frozen=True)
class Entitlements:
    max_queues: int | None
    max_operators: int | None
    max_tv_screens: int | None
    max_cabinets: int | None
    custom_branding: bool
    kiosk_enabled: bool
    advanced_analytics: bool
    telegram_digest: bool
    qr_poster: bool
    tv_voice_studio: bool
    online_booking: bool
    hr_enabled: bool = False
    has_custom_overrides: bool = False


PLANS = {
    Plan.basic: Entitlements(3, 5, 1, 5, False, False, False, False, False, False, False),
    Plan.pro: Entitlements(15, 25, 5, 25, True, True, True, True, True, True, True),
    Plan.enterprise: Entitlements(None, None, None, None, True, True, True, True, True, True, True),
}
# Legacy plan identifier, independent of a trial's expiration date.
PLANS[Plan.trial] = PLANS[Plan.pro]
RESOURCES = {
    "cabinets": (Cabinet, Cabinet.deleted_at.is_(None)),
    "queues": (Queue, Queue.deleted_at.is_(None)),
    "operators": (User, User.deleted_at.is_(None), User.role == UserRole.operator),
    "tv_screens": (TVScreen,),
}


def get_effective_entitlements(org):
    overrides = {k: None if v == -1 else v for k, v in (org.limit_overrides or {}).items() if v is not None}
    overrides.update({("kiosk_enabled" if k == "kiosk" else k): v
                      for k, v in (org.feature_overrides or {}).items() if v is not None})
    return replace(PLANS[org.plan], **overrides, hr_enabled=bool(org.hr_enabled),
                   has_custom_overrides=bool(overrides))


def end_date(org):
    return org.subscription_ends_at or (org.trial_ends_at if org.subscription_status == "trial" else None)


def effective_status(org, now=None):
    if end_date(org) and end_date(org) <= (now or utcnow()):
        return "expired"
    return org.subscription_status


def require_subscription(org):
    if effective_status(org) == "expired":
        raise HTTPException(403, {"code": "subscription_expired"})


def require_feature(org, name):
    if not getattr(get_effective_entitlements(org), name):
        raise HTTPException(403, {"code": "plan_feature_unavailable", "feature": name, "plan": org.plan})


def count_query(org_id, resource):
    model, *filters = RESOURCES[resource]
    return select(func.count()).select_from(model).where(model.organization_id == org_id, *filters)


async def check_creation(db, org_id, resource=None, *, feature=None):
    # Serialize quota reservations through commit, even for an empty resource set.
    query = select(Organization).where(Organization.id == org_id).execution_options(populate_existing=True)
    if resource:
        query = query.with_for_update(key_share=True)  # PostgreSQL FOR NO KEY UPDATE
    org = await db.scalar(query)
    if not org:
        raise HTTPException(404, "Organization not found")
    require_subscription(org)
    if feature:
        require_feature(org, feature)
    if resource:
        limit = getattr(get_effective_entitlements(org), "max_" + resource)
        if limit is not None and await db.scalar(count_query(org_id, resource)) >= limit:
            raise HTTPException(403, {"code": "plan_limit_reached", "resource": resource,
                                      "limit": limit, "plan": org.plan})


async def usage(db, org):
    plan = get_effective_entitlements(org)
    end = end_date(org)
    counts = (await db.execute(select(*[
        count_query(org.id, key).scalar_subquery().label(key) for key in RESOURCES
    ]))).mappings().one()
    return dict(plan=org.plan, plan_label={Plan.basic: "Старт", Plan.enterprise: "Сеть"}.get(org.plan, "Бизнес"),
                subscription_ends_at=end, days_remaining=max(0, ceil((end - utcnow()).total_seconds()/86400)) if end else None,
                has_custom_overrides=plan.has_custom_overrides, hr_enabled=plan.hr_enabled,
                subscription_status=effective_status(org), trial_ends_at=org.trial_ends_at,
                limits={k: v for k, v in vars(plan).items() if k.startswith("max_")},
                features={k: getattr(plan, k) for k in ("custom_branding", "kiosk_enabled", "advanced_analytics", "telegram_digest", "qr_poster", "tv_voice_studio", "online_booking")},
                usage=dict(counts), digest_enabled=org.digest_enabled, digest_chat_id=org.digest_chat_id,
                digest_time=org.digest_time)
