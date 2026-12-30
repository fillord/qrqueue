import asyncio
import json
from contextlib import asynccontextmanager
from unittest.mock import AsyncMock
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select

from app.redis import redis_client
from app.models.cabinet import Cabinet, CabinetOperator
from app.models.client import Client, PushSubscription
from app.models.enums import QueueStatus, TicketSource, TicketStatus, UserRole
from app.models.queue import Queue
from app.models.ticket import Ticket
from app.services import notifications, tickets as tickets_service, visitor_notifications as delivery, telegram
from tests.utils import login

pytestmark = pytest.mark.asyncio


async def drain():
    if delivery._pending:
        await asyncio.gather(*tuple(delivery._pending))


@pytest.fixture(autouse=True)
async def task_sessions(db_session, monkeypatch):
    # The test transaction is invisible to separate PostgreSQL connections.
    lock = asyncio.Lock()

    @asynccontextmanager
    async def isolated():
        async with lock:
            yield db_session

    monkeypatch.setattr(delivery, "async_session_factory", isolated)
    yield
    await drain()


async def _make_queue(db_session, organization, **kwargs) -> Queue:
    today = datetime.now(timezone.utc).date()
    queue = Queue(
        organization_id=organization.id,
        name=kwargs.pop("name", "Очередь"),
        ticket_prefix=kwargs.pop("ticket_prefix", "A"),
        status=kwargs.pop("status", QueueStatus.open),
        counter_date=kwargs.pop("counter_date", today),
        **kwargs,
    )
    db_session.add(queue)
    await db_session.commit()
    await db_session.refresh(queue)
    return queue


async def _make_cabinet(db_session, organization, queue, label="Кабинет") -> Cabinet:
    cabinet = Cabinet(organization_id=organization.id, queue_id=queue.id, label=label)
    db_session.add(cabinet)
    await db_session.commit()
    await db_session.refresh(cabinet)
    return cabinet


async def _assign_operator(db_session, cabinet, operator) -> None:
    db_session.add(CabinetOperator(cabinet_id=cabinet.id, user_id=operator.id))
    await db_session.commit()


async def _make_subscribed_client(db_session, endpoint) -> Client:
    client = Client(last_seen_at=datetime.now(timezone.utc))
    db_session.add(client)
    await db_session.commit()
    await db_session.refresh(client)
    db_session.add(
        PushSubscription(client_id=client.id, endpoint=endpoint, keys={"p256dh": "x", "auth": "y"})
    )
    await db_session.commit()
    return client


async def _make_waiting_ticket(db_session, organization, queue, *, number, client=None, created_at=None) -> Ticket:
    ticket = Ticket(
        organization_id=organization.id,
        queue_id=queue.id,
        client_id=client.id if client else None,
        number=number,
        display_number=f"{queue.ticket_prefix}-{number:03d}",
        status=TicketStatus.waiting,
        source=TicketSource.qr,
        # Ascending with `number` so ticket 1 is the oldest (first in line) —
        # matches how these tests read: ticket N is the Nth to arrive.
        created_at=created_at or (datetime.now(timezone.utc) - timedelta(minutes=100 - number)),
    )
    db_session.add(ticket)
    await db_session.commit()
    await db_session.refresh(ticket)
    return ticket


def _configure_vapid(monkeypatch):
    monkeypatch.setattr(notifications.settings, "vapid_public_key", "pub")
    monkeypatch.setattr(notifications.settings, "vapid_private_key", "priv")


def _payloads(calls):
    # data is a JSON string with ensure_ascii=True (\uXXXX-escaped) — decode
    # before asserting on Cyrillic content instead of substring-matching the
    # raw escaped string.
    return [json.loads(call["data"]) for call in calls]


async def test_call_next_triggers_push_with_expected_payload_and_still_calls_ticket(
    client, db_session, make_user, make_organization, monkeypatch
):
    _configure_vapid(monkeypatch)
    org = await make_organization(name="Push Called Организация")
    queue = await _make_queue(db_session, org)
    cabinet = await _make_cabinet(db_session, org, queue, label="Окно 5")
    operator, password = await make_user(
        email="push-op1@example.com", role=UserRole.operator, organization_id=org.id
    )
    await _assign_operator(db_session, cabinet, operator)

    visitor = await _make_subscribed_client(db_session, "https://push.example.com/called")
    ticket = await _make_waiting_ticket(db_session, org, queue, number=1, client=visitor)

    calls = []
    monkeypatch.setattr(notifications, "webpush", lambda **kw: calls.append(kw))

    await login(client, "push-op1@example.com", password)
    await client.post(f"/api/operator/cabinets/{cabinet.id}/select")
    resp = await client.post("/api/operator/call-next")

    await drain()
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "called"

    assert len(calls) == 1
    payload = _payloads(calls)[0]
    assert ticket.display_number in payload["title"]
    assert "Окно 5" in payload["body"]
    assert payload["ticket_id"] == str(ticket.id)


async def test_call_next_still_succeeds_when_push_delivery_raises(
    client, db_session, make_user, make_organization, monkeypatch
):
    _configure_vapid(monkeypatch)
    org = await make_organization(name="Push Failure Организация")
    queue = await _make_queue(db_session, org)
    cabinet = await _make_cabinet(db_session, org, queue)
    operator, password = await make_user(
        email="push-op2@example.com", role=UserRole.operator, organization_id=org.id
    )
    await _assign_operator(db_session, cabinet, operator)

    visitor = await _make_subscribed_client(db_session, "https://push.example.com/broken")
    await _make_waiting_ticket(db_session, org, queue, number=1, client=visitor)

    def _raise(**_kwargs):
        raise RuntimeError("push service unreachable")

    monkeypatch.setattr(notifications, "webpush", _raise)

    await login(client, "push-op2@example.com", password)
    await client.post(f"/api/operator/cabinets/{cabinet.id}/select")
    resp = await client.post("/api/operator/call-next")

    # The transition and the HTTP response must succeed regardless of the
    # push failure — push is strictly best-effort.
    await drain()
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "called"


async def test_one_person_ahead_notified_exactly_once_not_on_every_recompute(
    db_session, make_organization, monkeypatch
):
    _configure_vapid(monkeypatch)
    org = await make_organization(name="Push Position Организация")
    queue = await _make_queue(db_session, org)

    clients = [
        await _make_subscribed_client(db_session, f"https://push.example.com/pos-{i}") for i in range(5)
    ]
    tickets = [
        await _make_waiting_ticket(db_session, org, queue, number=i + 1, client=clients[i])
        for i in range(5)
    ]
    second = tickets[1]

    calls = []
    monkeypatch.setattr(notifications, "webpush", lambda **kw: calls.append(kw))

    await asyncio.gather(*(delivery.deliver(redis_client, queue.id, "approaching") for _ in range(3)))
    assert len(calls) == 1
    assert _payloads(calls)[0]["ticket_id"] == str(second.id)
    assert _payloads(calls)[0]["body"] == "Перед вами остался 1 человек — скоро ваш вызов (талон A-002)"
    assert 86390 <= await redis_client.ttl(f"notif:approaching:{second.id}") <= 86400
    await delivery.deliver(redis_client, queue.id, "approaching")
    assert len(calls) == 1


async def test_call_next_notifies_new_position_two_ticket_each_time_without_duplicates(
    client, db_session, make_user, make_organization, monkeypatch
):
    _configure_vapid(monkeypatch)
    org = await make_organization(name="Push Position Call Next Организация")
    queue = await _make_queue(db_session, org)
    cabinet = await _make_cabinet(db_session, org, queue)
    operator, password = await make_user(
        email="push-op3@example.com", role=UserRole.operator, organization_id=org.id
    )
    await _assign_operator(db_session, cabinet, operator)

    clients = [
        await _make_subscribed_client(db_session, f"https://push.example.com/cn-{i}") for i in range(6)
    ]
    for i in range(6):
        await _make_waiting_ticket(db_session, org, queue, number=i + 1, client=clients[i])

    calls = []
    monkeypatch.setattr(notifications, "webpush", lambda **kw: calls.append(kw))

    def approaching_titles():
        return [p["title"] for p in _payloads(calls) if p["title"].startswith("Скоро")]

    await login(client, "push-op3@example.com", password)
    await client.post(f"/api/operator/cabinets/{cabinet.id}/select")

    await client.post("/api/operator/call-next")
    await drain()
    assert len(approaching_titles()) == 1
    assert "A-003" in approaching_titles()[0]
    first_approaching = approaching_titles()[0]

    result = await db_session.execute(
        select(Ticket).where(Ticket.queue_id == queue.id, Ticket.status == TicketStatus.called)
    )
    current = result.scalar_one()
    await client.post(f"/api/operator/tickets/{current.id}/start")
    await client.post(f"/api/operator/tickets/{current.id}/finish")
    await client.post("/api/operator/call-next")

    await drain()
    assert len(approaching_titles()) == 2
    assert approaching_titles()[0] == first_approaching  # unchanged, not repeated
    assert "A-004" in approaching_titles()[1]


async def test_missed_call_push_uses_client_language(db_session, make_organization, monkeypatch):
    from app.models.enums import AuditActorType, Language
    _configure_vapid(monkeypatch)
    org = await make_organization(name='Missed call language')
    queue = await _make_queue(db_session, org)
    visitor = await _make_subscribed_client(db_session, 'https://push.example.com/missed')
    visitor.language = Language.en
    ticket = await _make_waiting_ticket(db_session, org, queue, number=1, client=visitor)
    ticket.status = TicketStatus.called
    await db_session.commit()
    calls = []
    monkeypatch.setattr(notifications, 'webpush', lambda **kw: calls.append(kw))
    await tickets_service.mark_no_show(db_session, redis_client, ticket=ticket, actor_type=AuditActorType.user, actor_id=None)
    await drain()
    assert _payloads(calls)[0]['title'].startswith('Missed call')
    assert _payloads(calls)[0]['ticket_id'] == str(ticket.id)


async def test_first_in_line_gets_no_approaching_notification(db_session, make_organization, monkeypatch):
    _configure_vapid(monkeypatch)
    org = await make_organization(name='Short queue')
    queue = await _make_queue(db_session, org)
    visitor = await _make_subscribed_client(db_session, 'https://push.example.com/short')
    ticket = await _make_waiting_ticket(db_session, org, queue, number=1, client=visitor)
    calls = []
    monkeypatch.setattr(notifications, 'webpush', lambda **kw: calls.append(kw))
    await delivery.deliver(redis_client, queue.id, "approaching")
    assert not calls
    assert not await redis_client.exists(f"notif:approaching:{ticket.id}")


async def test_telegram_and_push_on_leave_and_call(db_session, make_organization, monkeypatch):
    _configure_vapid(monkeypatch)
    monkeypatch.setattr(telegram, "enabled", lambda: True)
    send = AsyncMock(return_value=True)
    monkeypatch.setattr(telegram, "send_message", send)
    calls = []
    monkeypatch.setattr(notifications, "webpush", lambda **kw: calls.append(kw))
    org = await make_organization(default_language="en")
    queue = await _make_queue(db_session, org)
    owner = await _make_subscribed_client(db_session, "https://push.example.com/leaving")
    first = await _make_waiting_ticket(db_session, org, queue, number=1, client=owner)
    await _make_waiting_ticket(db_session, org, queue, number=2)
    person = await _make_subscribed_client(db_session, "https://push.example.com/visitor")
    third = await _make_waiting_ticket(db_session, org, queue, number=3, client=person)
    await redis_client.set(f"ticket_tg:{third.id}", "234", ex=86400)
    await tickets_service.leave(db_session, redis_client, ticket=first, client=owner)
    await drain()
    assert len(calls) == send.await_count == 1
    assert "1 person ahead" in send.await_args.args[1]
    third.status = TicketStatus.called
    third.cabinet_id = (await _make_cabinet(db_session, org, queue, "Desk 10")).id
    await db_session.commit()
    await delivery.deliver(redis_client, queue.id, "called", third.id)
    assert len(calls) == send.await_count == 2
    assert send.await_args.args[0] == 234 and "Desk 10" in send.await_args.args[1]


async def test_notification_channels_are_independent(monkeypatch):
    import uuid
    from unittest.mock import AsyncMock
    notice = delivery.Notice(uuid.uuid4(), None, "en", None, {})
    monkeypatch.setattr(delivery, "prepare", AsyncMock(return_value=notice))
    broken = AsyncMock(spec=delivery.NotificationChannel)
    broken.send.side_effect = TimeoutError
    other = AsyncMock(spec=delivery.NotificationChannel)
    monkeypatch.setattr(delivery, "CHANNELS", (broken, other))
    await delivery.deliver(redis_client, uuid.uuid4(), "approaching")
    broken.send.assert_awaited_once()
    other.send.assert_awaited_once_with(notice, redis_client)
