"""The oldest issue time still eligible for this queue's current working day."""
from datetime import datetime, time, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.queue import Queue, QueueSchedule


async def ticket_day_cutoff(db: AsyncSession, queue: Queue, timezone_name: str, now: datetime) -> datetime:
    local_now = now.astimezone(ZoneInfo(timezone_name))
    cutoff = datetime.combine(local_now.date(), time.min, tzinfo=local_now.tzinfo)
    # A midday break must not cancel people waiting for the next interval.
    closes = list((await db.scalars(select(QueueSchedule.closes_at).where(
        QueueSchedule.queue_id == queue.id, QueueSchedule.weekday == local_now.weekday(),
    ))).all())
    if closes and local_now.time() >= max(closes):
        cutoff = datetime.combine(local_now.date(), max(closes), tzinfo=local_now.tzinfo)
    return cutoff.astimezone(timezone.utc)
