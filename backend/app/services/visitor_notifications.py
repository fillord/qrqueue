"""Post-commit visitor delivery. Only IDs cross the request/task boundary."""
import asyncio
import logging
from dataclasses import dataclass
from typing import Protocol
from uuid import UUID

from redis.asyncio import Redis
from sqlalchemy import select

from app.config import settings
from app.db import async_session_factory
from app.models.cabinet import Cabinet
from app.models.client import Client, PushSubscription
from app.models.enums import TicketStatus
from app.models.organization import Organization
from app.models.ticket import Ticket
from app.services import notifications, telegram
from app.services.queue_order import waiting_order

logger = logging.getLogger(__name__)
TTL = 86400
_pending: set[asyncio.Task] = set()
APPROACHING = {
    "ru": "Перед вами остался 1 человек — скоро ваш вызов (талон {number})",
    "kk": "Алдыңызда 1 адам қалды — жақында шақырыласыз ({number} талоны)",
    "en": "1 person ahead of you — your turn is next (ticket {number})",
}


def push_available():
    return bool(settings.vapid_public_key and settings.vapid_private_key)


@dataclass(frozen=True)
class Notice:
    ticket_id: UUID
    client_id: UUID | None
    language: str
    legacy_chat: int | None
    payload: dict


class NotificationChannel(Protocol):
    async def send(self, notice: Notice, redis: Redis) -> None: ...


class WebPushChannel:
    async def send(self, notice: Notice, redis: Redis) -> None:
        if not notice.client_id or not push_available():
            return
        async with async_session_factory() as db:
            subscriptions = (await db.scalars(select(PushSubscription).where(
                PushSubscription.client_id == notice.client_id
            ))).all()
            # Release the connection before waiting on a push gateway.
            await db.commit()
            for subscription in subscriptions:
                await notifications.send_push(db, subscription, notice.payload)
            await db.commit()


class TelegramChannel:
    async def send(self, notice: Notice, redis: Redis) -> None:
        if not telegram.enabled():
            return
        linked = await redis.get(f"ticket_tg:{notice.ticket_id}")
        chat = int(linked) if linked else notice.legacy_chat
        if chat:
            # Only legacy authenticated links authorize cancellation callbacks.
            markup = telegram.ticket_buttons(str(notice.ticket_id), notice.language) if chat == notice.legacy_chat else None
            await telegram.send_message(chat, notice.payload["title"] + "\n" + notice.payload["body"], markup)


CHANNELS: tuple[NotificationChannel, ...] = (WebPushChannel(), TelegramChannel())


async def prepare(queue_id: UUID, kind: str, ticket_id: UUID | None) -> Notice | None:
    async with async_session_factory() as db:
        if kind == "approaching":
            # Same FIFO and returned-ticket priority as the public position snapshot.
            ticket = await db.scalar(select(Ticket).where(
                Ticket.queue_id == queue_id, Ticket.status == TicketStatus.waiting
            ).order_by(*waiting_order()).offset(1).limit(1))
        else:
            ticket = await db.get(Ticket, ticket_id)
        if not ticket or (kind == "called" and ticket.status != TicketStatus.called):
            return None
        client = await db.get(Client, ticket.client_id) if ticket.client_id else None
        org = await db.get(Organization, ticket.organization_id)
        language = (client and client.language) or org.default_language or "ru"
        room = await db.get(Cabinet, ticket.cabinet_id) if ticket.cabinet_id else None
        payload = notifications.ticket_message(language, kind, ticket, room.label if room else None, ahead=1)
        if kind == "approaching":
            payload["body"] = APPROACHING[language].format(number=ticket.display_number)
        return Notice(ticket.id, ticket.client_id, language, client and client.telegram_chat_id, payload)


async def deliver(redis, queue_id, kind, ticket_id=None):
    try:
        notice = await prepare(queue_id, kind, ticket_id)
        if not notice:
            return
        if kind == "approaching" and not await redis.set(
            f"notif:approaching:{notice.ticket_id}", "1", nx=True, ex=TTL
        ):
            return
        results = await asyncio.gather(*(c.send(notice, redis) for c in CHANNELS), return_exceptions=True)
        for channel, result in zip(CHANNELS, results):
            if isinstance(result, Exception):
                logger.warning("Visitor notification failed: %s", type(channel).__name__)
    except Exception:
        logger.exception("Visitor notification failed: %s", kind)


def schedule(redis: Redis, ticket: Ticket, kind: str | None = None, *, queue_id=None):
    if not (push_available() or telegram.enabled()):
        return
    for event in (["approaching", kind] if kind else ["approaching"]):
        task = asyncio.create_task(deliver(redis, queue_id or ticket.queue_id, event, ticket.id))
        _pending.add(task)
        task.add_done_callback(_pending.discard)
