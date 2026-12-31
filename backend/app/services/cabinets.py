import uuid
from datetime import datetime

from fastapi import HTTPException, status
from fastapi.encoders import jsonable_encoder
from redis.asyncio import Redis
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.plans import check_creation
from app.clock import utcnow
from app.models.cabinet import Cabinet, CabinetOperator
from app.models.enums import AuditActorType, CabinetStatus, QueueStatus, TicketStatus, UserRole
from app.models.organization import Organization
from app.models.queue import Queue
from app.models.ticket import Ticket
from app.models.user import User
from app.schemas.cabinet import CabinetCreate, CabinetUpdate
from app.services.audit import log_action
from app.services.errors import ServiceError
from app.services.queues import create_queue_record
from app.services.realtime import defer_event, organization_channel, publish_event, queue_channel

OPERATOR_CABINET_TTL_SECONDS = 12 * 60 * 60


async def create_cabinet(
    db: AsyncSession, organization: Organization, payload: CabinetCreate, actor: User
) -> Cabinet:
    await check_creation(db, organization.id, "cabinets")
    if payload.queue_id is not None:
        queue = await db.get(Queue, payload.queue_id)
        if queue is not None:
            await db.refresh(queue, with_for_update=True)
        if queue is None or queue.organization_id != organization.id or queue.deleted_at is not None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Queue not found")
        queue_id = queue.id
    else:
        prefix = payload.label.strip()[:1].upper() or "A"
        auto_queue = await create_queue_record(
            db,
            organization,
            name=payload.label,
            ticket_prefix=prefix,
            status_=QueueStatus.open,
        )
        await log_action(
            db,
            actor_type=AuditActorType.user,
            actor_id=actor.id,
            action="queue.created",
            entity_type="queue",
            entity_id=auto_queue.id,
            organization_id=organization.id,
            payload=jsonable_encoder({"name": auto_queue.name, "auto_created_for_cabinet": True}),
        )
        queue_id = auto_queue.id

    cabinet = Cabinet(organization_id=organization.id, queue_id=queue_id, label=payload.label)
    db.add(cabinet)
    await db.flush()

    await log_action(
        db,
        actor_type=AuditActorType.user,
        actor_id=actor.id,
        action="cabinet.created",
        entity_type="cabinet",
        entity_id=cabinet.id,
        organization_id=organization.id,
        payload=jsonable_encoder({"label": payload.label, "queue_id": queue_id}),
    )
    return cabinet


async def update_cabinet(
    db: AsyncSession, cabinet: Cabinet, payload: CabinetUpdate, actor: User
) -> Cabinet:
    lock_queues = {qid for qid in (cabinet.queue_id, payload.queue_id) if qid is not None}
    for qid in sorted(lock_queues, key=str):
        await db.execute(select(Queue.id).where(Queue.id == qid).with_for_update())
    await db.refresh(cabinet, with_for_update=True)
    changes = payload.model_dump(exclude_unset=True)

    if cabinet.current_ticket_id and any(
        key in changes and changes[key] != getattr(cabinet, key)
        for key in ("queue_id", "status", "is_active")
    ):
        raise HTTPException(409, "Cabinet has an active ticket")
    if changes.get("status") == CabinetStatus.busy and not cabinet.current_ticket_id:
        raise HTTPException(409, "No active ticket")

    if "queue_id" in changes and changes["queue_id"] is not None:
        queue = await db.get(Queue, changes["queue_id"])
        if queue is None or queue.organization_id != cabinet.organization_id or queue.deleted_at is not None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Queue not found")

    old_queue_id = cabinet.queue_id
    for field, value in changes.items():
        setattr(cabinet, field, value)
    await db.flush()

    action = "cabinet.deactivated" if changes.get("is_active") is False else "cabinet.updated"
    await log_action(
        db,
        actor_type=AuditActorType.user,
        actor_id=actor.id,
        action=action,
        entity_type="cabinet",
        entity_id=cabinet.id,
        organization_id=cabinet.organization_id,
        payload=jsonable_encoder(changes),
    )
    for qid in {old_queue_id, cabinet.queue_id} - {None}:
        defer_event(db, queue_channel(qid), "cabinet.updated", cabinet_id=str(cabinet.id))
    return cabinet


async def archive_cabinet(db: AsyncSession, cabinet: Cabinet, actor: User) -> None:
    await db.refresh(cabinet, with_for_update=True)
    active_ticket = await db.scalar(select(Ticket.id).where(
        Ticket.cabinet_id == cabinet.id,
        Ticket.status.in_([TicketStatus.called, TicketStatus.confirmed, TicketStatus.serving]),
    ).limit(1))
    if cabinet.current_ticket_id is not None or active_ticket is not None:
        raise HTTPException(status_code=409, detail={"code": "active_tickets"})
    cabinet.deleted_at = utcnow()
    cabinet.is_active = False
    cabinet.status = CabinetStatus.offline
    await db.flush()
    await log_action(db, actor_type=AuditActorType.user, actor_id=actor.id,
                     action="cabinet.archived", entity_type="cabinet", entity_id=cabinet.id,
                     organization_id=cabinet.organization_id, payload={"label": cabinet.label})
    if cabinet.queue_id is not None:
        defer_event(db, queue_channel(cabinet.queue_id), "cabinet.updated", cabinet_id=str(cabinet.id))
    defer_event(db, organization_channel(cabinet.organization_id), "cabinet.updated", cabinet_id=str(cabinet.id))


async def restore_cabinet(db: AsyncSession, cabinet: Cabinet, actor: User) -> Cabinet:
    if cabinet.queue_id is not None:
        queue = await db.get(Queue, cabinet.queue_id)
        if queue is None or queue.deleted_at is not None:
            raise HTTPException(status_code=409, detail={"code": "archived_queue"})
    await check_creation(db, cabinet.organization_id, "cabinets")
    cabinet.deleted_at = None
    cabinet.is_active = False
    cabinet.status = CabinetStatus.offline
    await db.flush()
    await log_action(db, actor_type=AuditActorType.user, actor_id=actor.id,
                     action="cabinet.restored", entity_type="cabinet", entity_id=cabinet.id,
                     organization_id=cabinet.organization_id)
    if cabinet.queue_id is not None:
        defer_event(db, queue_channel(cabinet.queue_id), "cabinet.updated", cabinet_id=str(cabinet.id))
    return cabinet


async def assign_operator(
    db: AsyncSession, cabinet: Cabinet, user_id: uuid.UUID, actor: User
) -> None:
    operator = await db.get(User, user_id)
    if (
        operator is None
        or operator.organization_id != cabinet.organization_id
        or operator.role != UserRole.operator
    ):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Operator not found")

    existing = await db.get(CabinetOperator, (cabinet.id, user_id))
    if existing is not None:
        return

    db.add(CabinetOperator(cabinet_id=cabinet.id, user_id=user_id))
    await db.flush()

    await log_action(
        db,
        actor_type=AuditActorType.user,
        actor_id=actor.id,
        action="cabinet.operator_assigned",
        entity_type="cabinet",
        entity_id=cabinet.id,
        organization_id=cabinet.organization_id,
        payload={"user_id": str(user_id)},
    )


async def unassign_operator(
    db: AsyncSession, cabinet: Cabinet, user_id: uuid.UUID, actor: User, redis: Redis | None = None
) -> None:
    existing = await db.get(CabinetOperator, (cabinet.id, user_id))
    if existing is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not assigned")

    await db.delete(existing)
    await db.flush()
    # Drop the operator's live selection; the queue event makes an open
    # operator WebSocket re-validate and close (see ws/routes.AccessRevoked).
    if redis is not None:
        await redis.delete(_operator_cabinet_key(user_id))
        if cabinet.queue_id is not None:
            await publish_event(redis, cabinet.queue_id, "access.revoked", user_id=str(user_id))

    await log_action(
        db,
        actor_type=AuditActorType.user,
        actor_id=actor.id,
        action="cabinet.operator_unassigned",
        entity_type="cabinet",
        entity_id=cabinet.id,
        organization_id=cabinet.organization_id,
        payload={"user_id": str(user_id)},
    )


async def list_cabinet_operators(db: AsyncSession, cabinet: Cabinet) -> list[User]:
    result = await db.execute(
        select(User)
        .join(CabinetOperator, CabinetOperator.user_id == User.id)
        .where(CabinetOperator.cabinet_id == cabinet.id)
        .order_by(User.full_name)
    )
    return list(result.scalars().all())


def _operator_cabinet_key(operator_id: uuid.UUID) -> str:
    return f"operator:{operator_id}:cabinet"


async def select_cabinet(
    db: AsyncSession, redis: Redis, *, operator: User, cabinet_id: uuid.UUID
) -> Cabinet:
    """Only a cabinet the operator is assigned to (via cabinet_operators) may be selected."""
    cabinet = await db.get(Cabinet, cabinet_id)
    if cabinet is None or not cabinet.is_active or cabinet.organization_id != operator.organization_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")

    assignment = await db.get(CabinetOperator, (cabinet_id, operator.id))
    if assignment is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")

    if cabinet.status == CabinetStatus.offline:
        cabinet.status = CabinetStatus.free
        await db.flush()

    await redis.set(_operator_cabinet_key(operator.id), str(cabinet.id), ex=OPERATOR_CABINET_TTL_SECONDS)
    return cabinet


async def _sync_queue_status_after_cabinet_change(
    db: AsyncSession, redis: Redis, cabinet: Cabinet
) -> None:
    if cabinet.queue_id is None:
        return
    queue = await db.get(Queue, cabinet.queue_id)
    if queue is None or queue.status == QueueStatus.closed:
        return

    result = await db.execute(
        select(Cabinet).where(Cabinet.queue_id == queue.id, Cabinet.is_active.is_(True))
    )
    active_cabinets = list(result.scalars().all())

    all_paused = bool(active_cabinets) and all(c.status == CabinetStatus.paused for c in active_cabinets)
    if all_paused and queue.status != QueueStatus.paused:
        queue.status = QueueStatus.paused
        await db.flush()
        defer_event(db, queue_channel(queue.id), "queue.status", status=queue.status.value)
    elif not all_paused and queue.status == QueueStatus.paused and not queue.manually_paused:
        queue.status = QueueStatus.open
        await db.flush()
        defer_event(db, queue_channel(queue.id), "queue.status", status=queue.status.value)


async def _lock_cabinet(db: AsyncSession, cabinet: Cabinet) -> None:
    """Same lock order as services/tickets.call_next (queue row, then the
    cabinet row) so a pause racing a call-next sees the other's outcome
    instead of overwriting it."""
    if cabinet.queue_id is not None:
        await db.execute(
            select(Queue).where(Queue.id == cabinet.queue_id)
            .with_for_update().execution_options(populate_existing=True)
        )
    await db.refresh(cabinet, with_for_update=True)


async def pause_cabinet(
    db: AsyncSession,
    redis: Redis,
    *,
    cabinet: Cabinet,
    operator: User,
    reason: str | None = None,
    now: datetime | None = None,
) -> Cabinet:
    await _lock_cabinet(db, cabinet)
    if cabinet.status == CabinetStatus.busy or cabinet.current_ticket_id is not None:
        raise ServiceError("active_ticket", 409)

    cabinet.status = CabinetStatus.paused
    await db.flush()

    await log_action(
        db,
        actor_type=AuditActorType.user,
        actor_id=operator.id,
        action="cabinet.paused",
        entity_type="cabinet",
        entity_id=cabinet.id,
        organization_id=cabinet.organization_id,
        payload={"reason": reason},
    )

    await _sync_queue_status_after_cabinet_change(db, redis, cabinet)
    return cabinet


async def resume_cabinet(
    db: AsyncSession, redis: Redis, *, cabinet: Cabinet, operator: User, now: datetime | None = None
) -> Cabinet:
    await _lock_cabinet(db, cabinet)
    if cabinet.status != CabinetStatus.paused:
        raise ServiceError("cabinet_not_paused", 409, status=cabinet.status.value)

    cabinet.status = CabinetStatus.free
    await db.flush()

    await log_action(
        db,
        actor_type=AuditActorType.user,
        actor_id=operator.id,
        action="cabinet.resumed",
        entity_type="cabinet",
        entity_id=cabinet.id,
        organization_id=cabinet.organization_id,
    )

    await _sync_queue_status_after_cabinet_change(db, redis, cabinet)
    return cabinet
