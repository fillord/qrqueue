from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException

from app.clock import utcnow
from app.config import settings
from app.models.enums import Language, Plan, TicketSource, TicketStatus, UserRole
from app.models.queue import Queue
from app.models.ticket import Ticket
from app.services import digests, telegram
from app.services.tickets import create_ticket
from tests.utils import login


async def admin(client, make_user, org):
    user, password = await make_user(email="owner@example.com", role=UserRole.org_admin, organization_id=org.id)
    await login(client, user.email, password)


async def test_onboarding_and_plan_change(client, make_user):
    sa, password = await make_user(email="owner@example.com", role=UserRole.superadmin)
    await login(client, sa.email, password)
    url = "/api/sa/organizations"
    before = utcnow()
    org = (await client.post(url, json={"name": "Team", "plan": "basic"})).json()
    assert org["subscription_status"] == "trial"
    assert before + timedelta(days=14) <= datetime.fromisoformat(org["trial_ends_at"]) <= utcnow() + timedelta(days=14)
    updated = (await client.patch(url + "/" + org["id"], json={"plan": "enterprise", "subscription_status": "active"})).json()
    assert updated["hr_enabled"] and updated["subscription_status"] == "active"
    other = (await client.post(url, json={"name": "Other", "plan": "enterprise", "hr_enabled": False})).json()
    assert not other["hr_enabled"]


@pytest.mark.parametrize("resource,path,limit", [("queues", "queues", 3), ("operators", "users", 5),
                                                 ("tv_screens", "tv-screens", 1)])
async def test_capacity(client, make_user, make_organization, resource, path, limit):
    org = await make_organization(plan=Plan.basic)
    await admin(client, make_user, org)
    for i in range(limit + 1):
        data = {"queues": dict(name=f"Service {i}", ticket_prefix=chr(65+i)),
                "operators": dict(email=f"person{i}@example.com", full_name="Operator", role="operator",
                                  password="strong-pass-1234"),
                "tv_screens": dict(name=f"Screen {i}")}[resource]
        response = await client.post("/api/admin/" + path, json=data)
        if i < limit:
            assert response.status_code == 201, response.text
    assert response.status_code == 403
    assert response.json()["detail"] == dict(code="plan_limit_reached", resource=resource, limit=limit, plan="basic")
    assert (await client.get("/api/admin/usage")).json()["usage"][resource] == limit


@pytest.mark.parametrize("status", ["trial", "expired"])
async def test_expired(client, db_session, make_user, make_organization, status):
    org = await make_organization(subscription_status=status, trial_ends_at=utcnow()-timedelta(days=1))
    await admin(client, make_user, org)
    assert (await client.get("/api/admin/usage")).json()["subscription_status"] == "expired"
    response = await client.post("/api/admin/queues", json={"name": "Service", "ticket_prefix": "A"})
    assert response.status_code == 403 and response.json()["detail"]["code"] == "subscription_expired"
    assert (await client.get("/api/admin/queues")).status_code == 200
    with pytest.raises(HTTPException) as err:
        await create_ticket(db_session, None, organization=org, queue=Queue(), source=TicketSource.qr)
    assert err.value.status_code == 403 and err.value.detail["code"] == "subscription_expired"


async def test_unlimited(client, make_user, make_organization, db_session):
    org = await make_organization(plan=Plan.enterprise)
    await admin(client, make_user, org)
    for i in range(16):
        db_session.add(Queue(organization_id=org.id, name=str(i), ticket_prefix=chr(65+i), counter_date=utcnow().date()))
    await db_session.flush()
    data = (await client.get("/api/admin/usage")).json()
    assert all(data["features"].values()) and set(data["limits"].values()) == {None}
    assert (await client.post("/api/admin/queues", json={"name": "Service", "ticket_prefix": "Z"})).status_code == 201


async def test_digest_settings(client, make_user, make_organization, db_session, monkeypatch):
    org = await make_organization(plan=Plan.basic)
    await admin(client, make_user, org)
    url = "/api/admin/digest"
    data = dict(digest_enabled=True, digest_chat_id="-12345", digest_time="17:00")
    assert (await client.put(url, json=data)).status_code == 403
    assert (await client.post(url+"/test")).status_code == 403
    org.plan = Plan.pro
    await db_session.commit()
    assert (await client.put(url, json={**data, "digest_time": "24:00"})).status_code == 422
    assert (await client.put(url, json=data)).json() == data
    assert (await client.post(url+"/test")).json()["detail"]["code"] == "telegram_not_configured"
    monkeypatch.setattr(settings, "telegram_bot_token", "mock")
    send = AsyncMock(return_value=True)
    monkeypatch.setattr(telegram, "send_message", send)
    assert (await client.post(url+"/test")).status_code == 200
    assert send.await_args.args[0] == -12345 and org.digest_last_sent_date is None


@pytest.mark.parametrize("lang,label", [(Language.en, "Served"), (Language.ru, "Обслужено"), (Language.kk, "Қызмет көрсетілді")])
async def test_daily_digest(db_session, make_organization, monkeypatch, lang, label):
    org = await make_organization(plan=Plan.pro, default_language=lang, timezone="Asia/Almaty",
                                  digest_chat_id="123", digest_enabled=True, digest_time="01:00")
    now = datetime(2026, 6, 1, 20, tzinfo=timezone.utc)
    queue = Queue(organization_id=org.id, name="Support", ticket_prefix="A", counter_date=now.date())
    db_session.add(queue)
    await db_session.flush()
    for n, status in enumerate([TicketStatus.served, TicketStatus.no_show], 1):
        db_session.add(Ticket(queue_id=queue.id, organization_id=org.id, number=n, display_number=str(n),
                              source=TicketSource.qr, status=status, created_at=now-timedelta(minutes=10),
                              called_at=now-timedelta(minutes=8), serving_started_at=now-timedelta(minutes=7),
                              finished_at=now, rating=5 if n == 1 else None))
    await db_session.flush()
    send = AsyncMock(side_effect=[False, True])
    monkeypatch.setattr(telegram, "send_message", send)
    monkeypatch.setattr(settings, "telegram_bot_token", "mock")
    assert not await digests.send_due(db_session, org.id, now-timedelta(seconds=1))
    with pytest.raises(HTTPException):
        await digests.send_due(db_session, org.id, now)
    assert org.digest_last_sent_date is None
    assert await digests.send_due(db_session, org.id, now)
    assert not await digests.send_due(db_session, org.id, now)
    assert send.await_count == 2
    assert all(part in send.await_args.args[1] for part in
               ["02.06.2026", label + ": 1", "Support", "50.0%", "2.0", "7.0", "5.0 (1)"])
