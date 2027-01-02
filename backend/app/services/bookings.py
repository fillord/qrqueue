import hashlib
import secrets
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from sqlalchemy import select

from app.clock import utcnow
from app.models.booking import Booking
from app.models.enums import AuditActorType, QueueStatus, TicketSource, TicketStatus
from app.models.queue import Queue, QueueSchedule
from app.models.ticket import Ticket
from app.plans import require_subscription
from app.services.realtime import publish_event
from app.services.tickets import _active_ticket, create_ticket

WINDOW = timedelta(minutes=30)


def digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


def bounds(org, day):
    start = datetime.combine(day, time.min, ZoneInfo(org.timezone))
    return start, start + timedelta(days=1)


async def service(db, org, queue_id, *, lock=False, settings=False):
    stmt = select(Queue).where(Queue.id == queue_id, Queue.organization_id == org.id, Queue.deleted_at.is_(None))
    if lock:
        stmt = stmt.with_for_update().execution_options(populate_existing=True)
    q = await db.scalar(stmt)
    if not q or not settings and not (q.is_active and q.booking_enabled):
        raise HTTPException(404, {"code": "queue_unavailable"})
    return q


async def slots(db, org, q, day: date, now):
    today = now.astimezone(ZoneInfo(org.timezone)).date()
    if not 0 <= (day - today).days < q.booking_horizon_days:
        return []
    start, end = bounds(org, day)
    hours = (await db.scalars(select(QueueSchedule).where(QueueSchedule.queue_id == q.id))).all()
    intervals = [(h.opens_at, h.closes_at) for h in hours if h.weekday == day.weekday()]
    if not hours:
        intervals = [(time(9), time(18))]
    # Count overlaps too, so changing the slot duration never loses existing reservations.
    busy = (await db.execute(select(Booking.slot_start, Booking.slot_end).where(
        Booking.queue_id == q.id, Booking.status.in_(("confirmed", "checked_in")),
        Booking.slot_start < end, Booking.slot_end > start))).all()
    step = timedelta(minutes=q.booking_slot_minutes)
    result = {}
    for opens, closes in sorted(intervals):
        cursor = datetime.combine(day, opens, start.tzinfo)
        while cursor + step <= datetime.combine(day, closes, start.tzinfo):
            a = cursor.astimezone(timezone.utc)
            cursor += step
            b = cursor.astimezone(timezone.utc)
            if a <= now or b - a != step or b.astimezone(start.tzinfo) != cursor:
                continue
            remaining = q.booking_max_per_slot - sum(x < b and y > a for x, y in busy)
            if remaining > 0:
                result[a] = dict(slot_start=a, slot_end=b, remaining=remaining)
    return list(result.values())


async def reserve(db, org, payload):
    require_subscription(org)
    q = await service(db, org, payload.queue_id, lock=True)
    day = payload.slot_start.astimezone(ZoneInfo(org.timezone)).date()
    free = await slots(db, org, q, day, utcnow())
    chosen = next((s for s in free if s["slot_start"] == payload.slot_start), None)
    if not chosen:
        raise HTTPException(409, {"code": "slot_unavailable"})
    start, end = bounds(org, day)
    used = set(await db.scalars(select(Booking.booking_code).where(
        Booking.queue_id == q.id, Booking.slot_start >= start, Booking.slot_start < end)))
    code = f"B-{secrets.randbelow(10000):04d}"
    while code in used:
        code = f"B-{secrets.randbelow(1000000):06d}"
    token = secrets.token_urlsafe(32)
    booking = Booking(organization_id=org.id, **payload.model_dump(exclude={"consent_accepted"}),
                      consent_accepted_at=utcnow(), slot_end=chosen["slot_end"],
                      booking_code=code, access_token=digest(token))
    db.add(booking)
    await db.commit()
    return booking, q, token


def card(org, q, b, now, *, staff=False):
    status = "expired" if b.status == "confirmed" and now > b.slot_end + WINDOW else b.status
    available = (q.booking_enabled and q.is_active and not q.deleted_at and q.status != QueueStatus.paused
                 and (q.status != QueueStatus.closed or q.schedule_open is False))
    result = dict(id=b.id, organization_name=org.name, **org.public_brand, timezone=org.timezone,
                  queue_id=q.id, queue_name=q.name, booking_code=b.booking_code, slot_start=b.slot_start,
                  slot_end=b.slot_end, status=status, ticket_id=b.ticket_id,
                  check_in_available=available, can_check_in=available and status == "confirmed"
                  and b.slot_start - WINDOW <= now <= b.slot_end + WINDOW)
    if staff:
        result.update(visitor_name=b.visitor_name, visitor_phone=b.visitor_phone, note=b.note)
    return result


async def change(db, redis, org, booking_id, action, *, client=None, actor=None, token=None):
    b = await db.scalar(select(Booking).where(Booking.organization_id == org.id, Booking.id == booking_id)
                        .with_for_update().execution_options(populate_existing=True))
    if not b or actor is None and not secrets.compare_digest(b.access_token, digest(token or "")):
        raise HTTPException(404, {"code": "booking_not_found"})
    q = await db.get(Queue, b.queue_id)
    now = utcnow()
    state = card(org, q, b, now)
    b.status = state["status"]
    created = None
    if action == "cancel" and b.status == "confirmed":
        b.status, b.cancelled_at = "cancelled", now
    elif action == "check-in" and b.status == "checked_in":
        # Manual admissions are initially unclaimed. Only a token holder can bind the ticket.
        if client and b.ticket_id:
            ticket = await db.get(Ticket, b.ticket_id, with_for_update=True)
            if ticket.client_id is None:
                if ticket.status in (TicketStatus.waiting, TicketStatus.called, TicketStatus.confirmed, TicketStatus.serving):
                    if await _active_ticket(db, client.id, q, org, now=now):
                        raise HTTPException(409, {"code": "already_in_queue"})
                ticket.client_id = client.id
    elif action == "check-in" and b.status == "confirmed" and not state["check_in_available"]:
        raise HTTPException(409, {"code": "queue_unavailable"})
    elif action == "check-in" and state["can_check_in"]:
        created = await create_ticket(
            db, redis, organization=org, queue=q, client=client, commit=False, now=now,
            source=TicketSource.registrar if actor else TicketSource.qr,
            actor_type=AuditActorType.user if actor else AuditActorType.client,
            actor_id=actor.id if actor else client.id, booking_admission=True)
        b.ticket_id, b.checked_in_at, b.status = created.id, now, "checked_in"
    elif action is not None:
        raise HTTPException(409, {"code": "check_in_window" if b.status == "confirmed" else "booking_inactive"})
    result = card(org, q, b, now, staff=actor is not None)
    if client and b.ticket_id:
        linked = await db.get(Ticket, b.ticket_id)
        result["can_open_ticket"] = linked.client_id == client.id
    await db.commit()
    if created:
        await publish_event(redis, q.id, "ticket.created", ticket_id=str(created.id), status=created.status.value)
    return result
