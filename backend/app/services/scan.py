import uuid
from datetime import datetime

from redis.asyncio import Redis
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import local_date, utcnow
from app.models.cabinet import Cabinet
from app.models.client import Client
from app.models.enums import CabinetStatus, QueueStatus, TicketSource, TicketStatus
from app.models.organization import Organization
from app.models.queue import Queue
from app.models.ticket import Ticket
from app.models.tv_screen import TVScreen
from app.services.hall_scan import hall_queues
from app.services.qr_poster import PREFIX as POSTER_PREFIX, resolve_poster
from app.services.geo import haversine_m
from app.services.queue_availability import within_schedule
from app.services.qr_tokens import QRTokenError, verify, verify_selection
from app.services.tickets import create_ticket
from app.services.wait_estimate import handling_times

_ACTIVE_STATUSES = (
    TicketStatus.waiting,
    TicketStatus.called,
    TicketStatus.confirmed,
    TicketStatus.serving,
)


async def queue_unavailability(db: AsyncSession, queue: Queue, organization: Organization, now: datetime) -> str | None:
    if not queue.is_active or queue.deleted_at is not None or queue.status == QueueStatus.closed:
        return "queue_closed"
    if queue.status == QueueStatus.paused:
        return "queue_paused"
    today = local_date(organization.timezone, now)
    if not await within_schedule(db, queue, today, now, organization.timezone):
        return "outside_schedule"
    if queue.daily_ticket_limit is not None:
        issued_today = 0 if queue.counter_date != today else queue.last_ticket_number
        if issued_today >= queue.daily_ticket_limit:
            return "daily_limit_reached"
    return None


async def queue_options(db: AsyncSession, queues: list[Queue], organization: Organization, now: datetime) -> list[dict]:
    """Public queue cards for hall QR and paired kiosks, scoped to allowed services."""
    ids = [q.id for q in queues]
    if not ids:
        return []
    waiting = dict((await db.execute(select(Ticket.queue_id, func.count()).where(
        Ticket.queue_id.in_(ids), Ticket.status == TicketStatus.waiting
    ).group_by(Ticket.queue_id))).all())
    capacity = dict((await db.execute(select(Cabinet.queue_id, func.count()).where(
        Cabinet.queue_id.in_(ids), Cabinet.is_active.is_(True),
        Cabinet.status.in_((CabinetStatus.free, CabinetStatus.busy)),
    ).group_by(Cabinet.queue_id))).all())
    averages = await handling_times(db, list(capacity), organization, now)
    entries = []
    for queue in queues:
        reason = await queue_unavailability(db, queue, organization, now)
        count = waiting.get(queue.id, 0)
        # Match build_ticket_detail for the visitor about to join in position count + 1.
        seconds = None
        if not reason and queue.id in averages:
            seconds = round(averages[queue.id] * (count + 1) / capacity[queue.id])
        entries.append({"id": queue.id, "name": queue.name, "status": queue.status,
                        "waiting_count": count, "estimated_wait_seconds": seconds,
                        "unavailable_reason": reason})
    return entries


class ScanError(Exception):
    def __init__(self, code: str, ticket_id: uuid.UUID | None = None):
        self.code = code
        self.ticket_id = ticket_id
        super().__init__(code)


async def scan(
    db: AsyncSession,
    redis: Redis,
    *,
    token: str,
    client: Client,
    selected_queue_id: uuid.UUID | None = None,
    lat: float | None = None,
    lng: float | None = None,
    now: datetime | None = None,
) -> Ticket:
    now = now or utcnow()

    try:
        if selected_queue_id is None:
            queue_id = verify(token, now)
        else:
            if token.startswith(POSTER_PREFIX):
                _, eligible = await resolve_poster(db, token)
            else:
                screen = await db.get(TVScreen, verify_selection(token, now))
                eligible = await hall_queues(db, screen) if screen else []
            if selected_queue_id not in {item.id for item in eligible}:
                raise ScanError("queue_unavailable")
            queue_id = selected_queue_id
    except QRTokenError as exc:
        raise ScanError(exc.reason) from exc

    queue = await db.get(Queue, queue_id)
    if queue is None or queue.deleted_at is not None:
        raise ScanError("token_invalid")

    organization = await db.get(Organization, queue.organization_id)
    if organization is None or not organization.is_active or organization.deleted_at is not None:
        raise ScanError("queue_unavailable")

    # 2. queue open, schedule, daily_ticket_limit
    unavailability = await queue_unavailability(db, queue, organization, now)
    if unavailability:
        raise ScanError(unavailability)

    # 3. geozone
    if queue.geo_radius_m is not None:
        if lat is None or lng is None:
            raise ScanError("geo_required")
        distance = haversine_m(float(queue.latitude), float(queue.longitude), lat, lng)
        if distance > queue.geo_radius_m:
            raise ScanError("geo_out_of_range")

    # 4. no active ticket already
    existing = await _find_active_ticket(db, client, queue, organization)
    if existing is not None:
        raise ScanError("already_in_queue", ticket_id=existing.id)

    return await create_ticket(
        db,
        redis,
        organization=organization,
        queue=queue,
        source=TicketSource.qr,
        client=client,
        now=now,
    )


async def _find_active_ticket(
    db: AsyncSession, client: Client, queue: Queue, organization: Organization
) -> Ticket | None:
    stmt = select(Ticket).where(
        Ticket.client_id == client.id,
        Ticket.status.in_(_ACTIVE_STATUSES),
    )
    if organization.one_ticket_per_org:
        stmt = stmt.where(Ticket.organization_id == organization.id)
    else:
        stmt = stmt.where(Ticket.queue_id == queue.id)

    result = await db.execute(stmt)
    return result.scalars().first()
