"""Daily summary, using the dashboard's local day and no-show denominator."""
import asyncio
import logging
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from sqlalchemy import func, select

from app.clock import utcnow
from app.config import settings
from app.db import async_session_factory
from app.models.organization import Organization
from app.models.queue import Queue
from app.models.ticket import Ticket
from app.plans import get_effective_entitlements, effective_status, require_feature, require_subscription
from app.services import telegram
from app.services.analytics import _range_to_utc, get_analytics

logger = logging.getLogger(__name__)
LABELS = {
    "ru": ("Обслужено", "Ожидание, мин", "Приём, мин", "Неявки", "Средняя оценка", "Самая загруженная очередь"),
    "kk": ("Қызмет көрсетілді", "Күту, мин", "Қабылдау, мин", "Келмегендер", "Орташа баға", "Ең көп сұранысқа ие кезек"),
    "en": ("Served", "Wait, min", "Service, min", "No-shows", "Average rating", "Busiest queue"),
}


async def summary(db, org, day):
    stats = await get_analytics(db, organization_id=org.id, timezone_name=org.timezone,
                                date_from=day, date_to=day)
    start, end = _range_to_utc(org.timezone, day, day)
    busiest = await db.scalar(
        select(Queue.name).join(Ticket, Ticket.queue_id == Queue.id)
        .where(Ticket.organization_id == org.id, Ticket.created_at >= start, Ticket.created_at < end)
        .group_by(Queue.id).order_by(func.count().desc(), Queue.name, Queue.id).limit(1)
    )

    def minutes(seconds):
        return "—" if seconds is None else f"{seconds / 60:.1f}"

    rate = stats["no_show_rate"]
    values = (stats["served_count"], minutes(stats["avg_wait_seconds"]), minutes(stats["avg_serving_seconds"]),
              f"{rate:.1%}" if rate is not None else "—",
              f"{stats['avg_rating'] or '—'} ({stats['ratings_count']})", busiest or "—")
    return "\n".join([f"{org.name} · {day:%d.%m.%Y}"] + [
        f"{label}: {value}" for label, value in zip(LABELS[org.default_language], values)
    ])


async def send(db, org, chat_id, day):
    require_feature(org, "telegram_digest")
    require_subscription(org)
    if not settings.telegram_bot_token:
        raise HTTPException(503, {"code": "telegram_not_configured"})
    if not chat_id:
        raise HTTPException(422, {"code": "digest_chat_required"})
    if not await telegram.send_message(int(chat_id), await summary(db, org, day)):
        raise HTTPException(502, {"code": "telegram_failed"})


async def send_due(db, org_id, now):
    # Lock one tenant only. Other processes skip this row until the send commits.
    org = await db.scalar(select(Organization).where(
        Organization.id == org_id, Organization.digest_enabled, Organization.is_active,
        Organization.deleted_at.is_(None)
    ).with_for_update(skip_locked=True, key_share=True).execution_options(populate_existing=True))
    if not org or not get_effective_entitlements(org).telegram_digest or effective_status(org, now) == "expired":
        return False
    local = now.astimezone(ZoneInfo(org.timezone))
    if local.strftime("%H:%M") < org.digest_time or (
        org.digest_last_sent_date and org.digest_last_sent_date >= local.date()
    ):
        return False
    await send(db, org, org.digest_chat_id, local.date())
    org.digest_last_sent_date = local.date()
    await db.flush()
    return True


async def run_once():
    async with async_session_factory() as db:
        ids = (await db.scalars(select(Organization.id).where(
            Organization.digest_enabled, Organization.is_active, Organization.deleted_at.is_(None)
        ))).all()
    for org_id in ids:
        try:
            async with async_session_factory.begin() as db:
                await send_due(db, org_id, utcnow())
        except HTTPException as exc:
            logger.warning("Digest %s: %s", org_id, exc.detail["code"])
        except Exception:
            logger.exception("Digest failed for %s", org_id)


async def digest_loop():
    while True:
        try:
            await run_once()
        except Exception:
            logger.exception("Daily digest tick failed")
        await asyncio.sleep(60)
