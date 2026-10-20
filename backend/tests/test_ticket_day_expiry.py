from datetime import datetime, time, timedelta
from io import BytesIO
from unittest.mock import AsyncMock
from zoneinfo import ZoneInfo

import pytest
from openpyxl import load_workbook
from sqlalchemy import select

from app.models.audit_log import AuditLog
from app.models.cabinet import Cabinet
from app.models.client import Client
from app.models.enums import AuditActorType, CabinetStatus, QueueStatus, TicketSource, TicketStatus, UserRole
from app.models.queue import Queue, QueueSchedule
from app.models.ticket import Ticket
from app.redis import redis_client
from app.services import tickets
from app.services.admin_operations import daily_report_xlsx, get_daily_report
from app.services.errors import ServiceError
from app.services.queue_day import ticket_day_cutoff
from app.workers.schedules import run_once

TZ = ZoneInfo('Asia/Almaty')


def at(day=0, hour=10, minute=0):
    return datetime(2026, 10, 19 + day, hour, minute, tzinfo=TZ)  # Monday


async def setup(db, make_organization, *, intervals=((9, 18),), timezone='Asia/Almaty'):
    org = await make_organization(timezone=timezone)
    queue = Queue(organization_id=org.id, name='Day test', ticket_prefix='D',
                  status=QueueStatus.open, counter_date=at().date(), last_ticket_number=17)
    db.add(queue)
    await db.flush()
    for weekday in range(5):
        for start, end in intervals:
            db.add(QueueSchedule(queue_id=queue.id, weekday=weekday, opens_at=time(start), closes_at=time(end)))
    await db.commit()
    return org, queue


async def seed(db, org, queue, *, status=TicketStatus.waiting, created=None, number=1, cabinet=None, client=None):
    row = Ticket(organization_id=org.id, queue_id=queue.id, number=number, display_number=f'D-{number:03}',
                 status=status, source=TicketSource.qr, created_at=created or at(),
                 cabinet_id=cabinet.id if cabinet else None, client_id=client.id if client else None)
    db.add(row)
    await db.flush()
    return row


async def test_closing_expires_pending_but_keeps_service_history_and_separate_report(db_session, make_organization):
    org, queue = await setup(db_session, make_organization)
    cabinet = Cabinet(organization_id=org.id, queue_id=queue.id, label='Room', status=CabinetStatus.busy)
    db_session.add(cabinet)
    await db_session.flush()
    waiting = await seed(db_session, org, queue)
    called = await seed(db_session, org, queue, status=TicketStatus.called, number=2, cabinet=cabinet)
    confirmed = await seed(db_session, org, queue, status=TicketStatus.confirmed, number=3)
    serving = await seed(db_session, org, queue, status=TicketStatus.serving, number=4)
    served = await seed(db_session, org, queue, status=TicketStatus.served, number=5)
    missed = await seed(db_session, org, queue, status=TicketStatus.no_show, number=6)
    cabinet.current_ticket_id = called.id
    await db_session.commit()
    await run_once(db_session, redis_client, now=at(hour=18))
    for row in [waiting, called, confirmed]:
        await db_session.refresh(row)
        assert row.status == TicketStatus.expired
        assert row.finished_at == at(hour=18)
    for row, status in [(serving, TicketStatus.serving), (served, TicketStatus.served), (missed, TicketStatus.no_show)]:
        await db_session.refresh(row)
        assert row.status == status
    await db_session.refresh(cabinet)
    assert cabinet.status == CabinetStatus.free and cabinet.current_ticket_id is None
    logs = list((await db_session.scalars(select(AuditLog).where(
        AuditLog.organization_id == org.id, AuditLog.action == 'ticket.expired'))).all())
    assert len(logs) == 3
    assert {log.payload['previous_status'] for log in logs} == {'waiting', 'called', 'confirmed'}
    await run_once(db_session, redis_client, now=at(hour=19))
    assert len((await db_session.scalars(select(AuditLog).where(
        AuditLog.organization_id == org.id, AuditLog.action == 'ticket.expired'))).all()) == 3
    report = await get_daily_report(db_session, org, at().date())
    assert report['expired_count'] == report['by_queue'][0]['expired_count'] == 3
    assert report['issued_count'] == 6 and report['active_count'] == 1
    assert report['left_count'] == 0 and report['no_show_count'] == 1
    for lang, label in [('ru', 'Закрыты в конце дня'), ('kk', 'Күн соңында жабылды'), ('en', 'Expired at day end')]:
        book = load_workbook(BytesIO(daily_report_xlsx(report, lang)))
        rows = list(book.active.values)
        assert any(row[0] == label and row[1] == 3 for row in rows)


@pytest.mark.parametrize('timezone', ['Asia/Almaty', 'Pacific/Honolulu', 'Europe/Berlin'])
async def test_unscheduled_queue_expires_at_local_midnight_not_utc(db_session, make_organization, timezone):
    org, queue = await setup(db_session, make_organization, intervals=(), timezone=timezone)
    midnight = datetime(2026, 10, 20, tzinfo=ZoneInfo(timezone))
    old = await seed(db_session, org, queue, created=midnight - timedelta(seconds=1))
    fresh = await seed(db_session, org, queue, created=midnight, number=2)
    await db_session.commit()
    await run_once(db_session, redis_client, now=midnight - timedelta(microseconds=1))
    await db_session.refresh(old)
    assert old.status == TicketStatus.waiting
    await run_once(db_session, redis_client, now=midnight)
    await db_session.refresh(old)
    await db_session.refresh(fresh)
    await db_session.refresh(queue)
    assert old.status == TicketStatus.expired and fresh.status == TicketStatus.waiting
    assert queue.status == QueueStatus.open and queue.schedule_open is None


async def test_midday_break_does_not_cancel_the_day_but_last_close_does(db_session, make_organization):
    org, queue = await setup(db_session, make_organization, intervals=((9, 12), (14, 18)))
    row = await seed(db_session, org, queue)
    await db_session.commit()
    await run_once(db_session, redis_client, now=at(hour=13))
    await db_session.refresh(row)
    assert row.status == TicketStatus.waiting
    await run_once(db_session, redis_client, now=at(hour=14))
    await run_once(db_session, redis_client, now=at(hour=18))
    await db_session.refresh(row)
    assert row.status == TicketStatus.expired


async def test_restart_during_next_open_period_catches_up_without_schedule_edge(db_session, make_organization):
    org, queue = await setup(db_session, make_organization)
    queue.schedule_open = True
    old = await seed(db_session, org, queue)
    fresh = await seed(db_session, org, queue, created=at(day=1), number=2)
    await db_session.commit()
    await run_once(db_session, redis_client, now=at(day=1))
    await db_session.refresh(old)
    await db_session.refresh(fresh)
    assert old.status == TicketStatus.expired and fresh.status == TicketStatus.waiting


@pytest.mark.parametrize('source', [TicketSource.qr, TicketSource.registrar, TicketSource.kiosk])
async def test_new_issue_cleans_previous_day_and_restarts_numbering_without_worker(db_session, make_organization, source):
    org, queue = await setup(db_session, make_organization)
    client = Client(last_seen_at=at())
    db_session.add(client)
    await db_session.flush()
    old = await seed(db_session, org, queue, client=client)
    await db_session.commit()
    new = await tickets.create_ticket(db_session, AsyncMock(), organization=org, queue=queue,
        client=client if source == TicketSource.qr else None, source=source, now=at(day=1))
    await db_session.refresh(old)
    assert old.status == TicketStatus.expired
    assert new.number == 1 and new.display_number == 'D-001'


async def test_call_next_cannot_call_yesterdays_ticket_even_with_worker_stopped(db_session, make_organization, make_user):
    org, queue = await setup(db_session, make_organization)
    operator, _ = await make_user(email='expiry-op@example.com', role=UserRole.operator, organization_id=org.id)
    cabinet = Cabinet(organization_id=org.id, queue_id=queue.id, label='Room', status=CabinetStatus.busy)
    db_session.add(cabinet)
    await db_session.flush()
    old = await seed(db_session, org, queue, status=TicketStatus.called, cabinet=cabinet)
    fresh = await seed(db_session, org, queue, created=at(day=1), number=2)
    cabinet.current_ticket_id = old.id
    await db_session.commit()
    called = await tickets.call_next(db_session, AsyncMock(), queue=queue, cabinet=cabinet,
                                    operator=operator, now=at(day=1))
    assert called.id == fresh.id
    await db_session.refresh(old)
    assert old.status == TicketStatus.expired


async def test_expiry_does_not_release_cabinet_serving_another_ticket(db_session, make_organization):
    org, queue = await setup(db_session, make_organization)
    cabinet = Cabinet(organization_id=org.id, queue_id=queue.id, label='Room', status=CabinetStatus.busy)
    db_session.add(cabinet)
    await db_session.flush()
    old = await seed(db_session, org, queue, status=TicketStatus.confirmed, cabinet=cabinet)
    serving = await seed(db_session, org, queue, status=TicketStatus.serving, number=2, cabinet=cabinet)
    cabinet.current_ticket_id = serving.id
    await db_session.commit()
    await run_once(db_session, redis_client, now=at(hour=18))
    await db_session.refresh(cabinet)
    assert cabinet.current_ticket_id == serving.id and cabinet.status == CabinetStatus.busy
    await db_session.refresh(old)
    assert old.status == TicketStatus.expired


async def test_empty_next_call_still_commits_expiry(db_session, make_organization, make_user):
    org, queue = await setup(db_session, make_organization)
    operator, _ = await make_user(email='expiry-empty@example.com', role=UserRole.operator, organization_id=org.id)
    cabinet = Cabinet(organization_id=org.id, queue_id=queue.id, label='Empty', status=CabinetStatus.free)
    db_session.add(cabinet)
    old = await seed(db_session, org, queue)
    await db_session.commit()
    with pytest.raises(ServiceError) as exc:
        await tickets.call_next(db_session, AsyncMock(), queue=queue, cabinet=cabinet,
                                operator=operator, now=at(day=1))
    assert exc.value.code == 'queue_empty'
    await db_session.refresh(old)
    assert old.status == TicketStatus.expired


async def test_call_rechecks_time_after_waiting_for_queue_lock(db_session, make_organization, make_user, monkeypatch):
    org, queue = await setup(db_session, make_organization)
    operator, _ = await make_user(email='expiry-lock-clock@example.com', role=UserRole.operator, organization_id=org.id)
    cabinet = Cabinet(organization_id=org.id, queue_id=queue.id, label='Clock', status=CabinetStatus.free)
    db_session.add(cabinet)
    old = await seed(db_session, org, queue)
    await db_session.commit()
    current = at(hour=17, minute=59)
    original_lock = tickets._lock_queues

    async def lock_after_close(db, *queue_ids):
        nonlocal current
        await original_lock(db, *queue_ids)
        current = at(hour=18)

    monkeypatch.setattr(tickets, '_lock_queues', lock_after_close)
    monkeypatch.setattr(tickets, 'utcnow', lambda: current)
    with pytest.raises(ServiceError) as exc:
        await tickets.call_next(db_session, AsyncMock(), queue=queue, cabinet=cabinet, operator=operator)
    assert exc.value.code == 'queue_empty'
    await db_session.refresh(old)
    assert old.status == TicketStatus.expired


@pytest.mark.parametrize('action', ['recall', 'confirm', 'start_serving', 'return_to_queue', 'transfer', 'leave'])
async def test_previous_day_tickets_cannot_be_reactivated_or_served(db_session, make_organization, make_user, action):
    org, queue = await setup(db_session, make_organization)
    operator, _ = await make_user(email='expiry-guard@example.com', role=UserRole.operator, organization_id=org.id)
    client = Client(last_seen_at=at())
    db_session.add(client)
    await db_session.flush()
    row = await seed(db_session, org, queue, status=TicketStatus.no_show if action == 'return_to_queue' else TicketStatus.called, client=client)
    await db_session.commit()
    arguments = {'ticket': row, 'now': at(day=1)}
    if action in ('confirm', 'leave'):
        arguments['client'] = client
    else:
        arguments['operator'] = operator
    if action == 'transfer':
        arguments.update(target_queue=queue, organization=org)
    with pytest.raises(ServiceError) as exc:
        await getattr(tickets, action)(db_session, AsyncMock(), **arguments)
    assert exc.value.code == 'ticket_expired'


async def test_serving_ticket_can_finish_after_closing(db_session, make_organization, make_user):
    org, queue = await setup(db_session, make_organization)
    operator, _ = await make_user(email='expiry-finish@example.com', role=UserRole.operator, organization_id=org.id)
    row = await seed(db_session, org, queue, status=TicketStatus.serving)
    row.serving_started_at = at(hour=17)
    await db_session.commit()
    await run_once(db_session, redis_client, now=at(day=1))
    result = await tickets.finish(db_session, AsyncMock(), ticket=row, operator=operator, now=at(day=1))
    assert result.status == TicketStatus.served


async def test_expiry_rolls_back_without_event_or_data_loss(db_session, make_organization, monkeypatch):
    from app.services import realtime
    import asyncio
    org, queue = await setup(db_session, make_organization)
    row = await seed(db_session, org, queue)
    await db_session.commit()
    row_id = row.id
    publish = AsyncMock()
    monkeypatch.setattr(redis_client, 'publish', publish)
    assert await tickets.expire_queue_tickets(db_session, queue=queue, organization=org, now=at(hour=18)) == 1
    async with db_session.begin_nested():
        await db_session.flush()
    if realtime._background_tasks:
        await asyncio.gather(*realtime._background_tasks)
    publish.assert_not_called()
    await db_session.rollback()
    if realtime._background_tasks:
        await asyncio.gather(*realtime._background_tasks)
    publish.assert_not_called()
    assert (await db_session.get(Ticket, row_id)).status == TicketStatus.waiting
