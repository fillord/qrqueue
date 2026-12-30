from uuid import UUID
from collections import defaultdict
from datetime import datetime, time as dt_time, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import utcnow
from app.models.enums import TicketStatus
from app.models.organization import Organization
from app.models.queue import Queue
from app.models.ticket import Ticket

MIN_SAMPLES = 5
MAX_SAMPLES = 20


async def estimate_wait_seconds(
    db: AsyncSession, queue: Queue, organization: Organization, now: datetime | None = None
) -> int | None:
    """Average handling time (finished_at - serving_started_at) over the
    last MAX_SAMPLES tickets served today in this queue. None if there
    isn't enough history yet (MIN_SAMPLES) — no guessing a number.
    """
    averages = await handling_times(db, [queue.id], organization, now or utcnow())
    return averages.get(queue.id)


async def handling_times(
    db: AsyncSession, queue_ids: list[UUID], organization: Organization, now: datetime
) -> dict[UUID, int]:
    """Use the same local day and sample window on a single pass and a hall screen."""
    if not queue_ids:
        return {}
    tz = ZoneInfo(organization.timezone)
    start_local = datetime.combine(now.astimezone(tz).date(), dt_time.min, tzinfo=tz)
    ranked = select(
        Ticket.queue_id, Ticket.serving_started_at, Ticket.finished_at,
        func.row_number().over(partition_by=Ticket.queue_id, order_by=Ticket.finished_at.desc()).label("rank"),
    ).where(
        Ticket.queue_id.in_(queue_ids),
        Ticket.status == TicketStatus.served,
        Ticket.serving_started_at.is_not(None),
        Ticket.finished_at >= start_local.astimezone(timezone.utc),
    ).subquery()
    rows = await db.execute(select(ranked).where(ranked.c.rank <= MAX_SAMPLES))
    durations = defaultdict(list)
    for row in rows:
        durations[row.queue_id].append((row.finished_at - row.serving_started_at).total_seconds())
    return {key: round(sum(values) / len(values)) for key, values in durations.items()
            if len(values) >= MIN_SAMPLES}
