from fastapi import HTTPException, status
from fastapi.encoders import jsonable_encoder
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.enums import AuditActorType, CabinetStatus, QueueStatus
from app.models.cabinet import Cabinet
from app.models.tv_screen import TVScreen
from app.models.department import Department
from app.models.organization import Organization
from app.models.queue import Queue
from app.models.ticket import Ticket
from app.models.enums import TicketStatus
from app.clock import utcnow
from app.models.user import User
from app.schemas.organization import OrganizationCreate, OrganizationSelfUpdate, OrganizationUpdate
from app.services.audit import log_action
from app.services.realtime import defer_event, organization_channel, queue_channel
from app.services.slug import generate_unique_slug
from app.services.tv_screens import _generate_pairing_code
from datetime import datetime, timedelta
from app.models.enums import Plan
from app.plans import require_subscription, get_effective_entitlements
from zoneinfo import ZoneInfo


_TEMPLATES = {
    "clinic": (("Регистратура", "Р", "Регистратура"), ("Приём врача", "В", "Кабинет 1"), ("Анализы", "А", "Кабинет 2")),
    "service_center": (("Консультация", "К", "Окно 1"), ("Приём документов", "Д", "Окно 2"), ("Выдача документов", "Г", "Окно 3")),
}


async def list_organizations(db: AsyncSession) -> list[Organization]:
    result = await db.execute(select(Organization).where(Organization.deleted_at.is_(None)).order_by(Organization.name))
    return list(result.scalars().all())


async def create_organization(
    db: AsyncSession, payload: OrganizationCreate, actor: User
) -> Organization:
    slug = payload.slug or await generate_unique_slug(db, payload.name)

    org = Organization(
        name=payload.name,
        slug=slug,
        timezone=payload.timezone,
        default_language=payload.default_language,
        logo_url=payload.logo_url,
        brand_color=payload.brand_color,
        plan=payload.plan,
        subscription_status=payload.subscription_status,
        trial_ends_at=payload.trial_ends_at or (
            utcnow() + timedelta(days=14) if payload.subscription_status == "trial" else None
        ),
        hr_enabled=payload.hr_enabled if payload.hr_enabled is not None else payload.plan == Plan.enterprise,
        one_ticket_per_org=payload.one_ticket_per_org,
    )
    if not get_effective_entitlements(org).custom_branding and (payload.brand_color or payload.logo_url):
        raise HTTPException(403, {"code": "plan_feature_unavailable", "feature": "custom_branding"})
    db.add(org)
    await db.flush()

    if payload.template != "blank":
        require_subscription(org)
        today = datetime.now(ZoneInfo(payload.timezone)).date()
        for queue_name, prefix, cabinet_name in _TEMPLATES[payload.template]:
            queue = Queue(organization_id=org.id, name=queue_name, ticket_prefix=prefix,
                          status=QueueStatus.closed, counter_date=today, is_active=False)
            db.add(queue)
            await db.flush()
            db.add(Cabinet(organization_id=org.id, queue_id=queue.id, label=cabinet_name,
                           status=CabinetStatus.offline, is_active=False))
        db.add(TVScreen(organization_id=org.id, name="Табло очередей",
                        pairing_code=await _generate_pairing_code(db), language=payload.default_language,
                        display_mode="queue"))
        if payload.template == "clinic":
            db.add(Department(organization_id=org.id, name="Общее отделение"))
            if get_effective_entitlements(org).max_tv_screens != 1:
                db.add(TVScreen(organization_id=org.id, name="Расписание",
                                pairing_code=await _generate_pairing_code(db), language=payload.default_language,
                                display_mode="schedule"))

    await log_action(
        db,
        actor_type=AuditActorType.user,
        actor_id=actor.id,
        action="organization.created",
        entity_type="organization",
        entity_id=org.id,
        organization_id=org.id,
        payload=jsonable_encoder(payload.model_dump(exclude_unset=True) | {"slug": slug}),
    )
    return org


async def update_organization(
    db: AsyncSession,
    org: Organization,
    payload: OrganizationUpdate | OrganizationSelfUpdate,
    actor: User,
) -> Organization:
    changes = payload.model_dump(exclude_unset=True)
    if changes.get("plan") == Plan.enterprise and org.plan != Plan.enterprise:
        changes.setdefault("hr_enabled", True)
    target_plan = get_effective_entitlements(Organization(
        plan=changes.get("plan", org.plan), feature_overrides=changes.get("feature_overrides", org.feature_overrides)
    ))
    if not target_plan.telegram_digest and org.digest_enabled:
        changes["digest_enabled"] = False
    if not target_plan.custom_branding and any(
        changes.get(k) and changes[k] != getattr(org, k) for k in ("logo_url", "brand_color")
    ):
        raise HTTPException(403, {"code": "plan_feature_unavailable", "feature": "custom_branding"})
    if changes.get("subscription_status", org.subscription_status) == "trial":
        if "subscription_ends_at" in changes:
            changes["trial_ends_at"] = changes["subscription_ends_at"]
        elif "trial_ends_at" in changes or org.subscription_status != "trial":
            changes["trial_ends_at"] = changes.get("trial_ends_at") or utcnow() + timedelta(days=14)
            changes["subscription_ends_at"] = None
    elif org.subscription_status == "trial" and "subscription_ends_at" not in changes:
        changes["subscription_ends_at"] = None
    if changes.get("is_active") == org.is_active:
        changes.pop("is_active", None)
    for field, value in changes.items():
        setattr(org, field, value)
    await db.flush()

    if "is_active" in changes:
        await db.execute(update(User).where(User.organization_id == org.id).values(auth_version=User.auth_version + 1))

    if changes:
        defer_event(db, organization_channel(org.id), "organization.updated")
        queue_ids = (await db.execute(select(Queue.id).where(Queue.organization_id == org.id))).scalars().all()
        for queue_id in queue_ids:
            defer_event(db, queue_channel(queue_id), "organization.updated")

    action = "organization.deactivated" if changes.get("is_active") is False else "organization.updated"
    await log_action(
        db,
        actor_type=AuditActorType.user,
        actor_id=actor.id,
        action=action,
        entity_type="organization",
        entity_id=org.id,
        organization_id=org.id,
        payload=jsonable_encoder(changes),
    )
    return org


async def archive_organization(db: AsyncSession, org: Organization, actor: User) -> None:
    active = await db.scalar(select(Ticket.id).where(
        Ticket.organization_id == org.id,
        Ticket.status.in_([TicketStatus.waiting, TicketStatus.called, TicketStatus.confirmed, TicketStatus.serving]),
    ).limit(1))
    if active is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail={"code": "active_tickets"})
    org.deleted_at = utcnow()
    org.is_active = False
    await db.flush()
    await db.execute(update(User).where(User.organization_id == org.id).values(auth_version=User.auth_version + 1))
    await log_action(db, actor_type=AuditActorType.user, actor_id=actor.id,
                     action="organization.archived", entity_type="organization", entity_id=org.id,
                     organization_id=org.id, payload={"name": org.name, "slug": org.slug})
    defer_event(db, organization_channel(org.id), "organization.updated")
    queue_ids = (await db.execute(select(Queue.id).where(Queue.organization_id == org.id))).scalars().all()
    for queue_id in queue_ids:
        defer_event(db, queue_channel(queue_id), "organization.updated")


async def restore_organization(db: AsyncSession, org: Organization, actor: User) -> Organization:
    org.deleted_at = None
    org.is_active = False  # Restoration never reopens public queues automatically.
    await db.flush()
    await log_action(db, actor_type=AuditActorType.user, actor_id=actor.id,
                     action="organization.restored", entity_type="organization", entity_id=org.id,
                     organization_id=org.id)
    return org
