import asyncio
from datetime import time, timedelta
from unittest.mock import AsyncMock
from uuid import uuid4
from zoneinfo import ZoneInfo

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import delete, select

from app.api import bookings as booking_api
from app.clock import utcnow
from app.db import async_session_factory
from app.main import app
from app.models.enums import Language, Plan, UserRole
from app.models.organization import Organization
from app.models.queue import Queue, QueueSchedule
from app.models.ticket import Ticket
from app.services import bookings
from tests.test_control_plane import authorize
from tests.test_tv import _make_queue
from tests.utils import login


def target(org, q):
    tomorrow = utcnow().astimezone(ZoneInfo(org.timezone)) + timedelta(days=1)
    at = tomorrow.replace(hour=10, minute=0, second=0, microsecond=0)
    return (f"/api/public/orgs/{org.slug}/booking", at,
            dict(queue_id=str(q.id), slot_start=at.isoformat(), visitor_name="Ada", consent_accepted=True))


@pytest.mark.parametrize("plan", list(Plan))
async def test_booking_features(plan, client, db_session, make_user, make_organization):
    org = await make_organization(plan=plan)
    url, _, body = target(org, await _make_queue(db_session, org))
    assert (await client.get(url)).status_code == (403 if plan == Plan.basic else 200)
    await authorize(client, make_user)
    for value in (True, False):
        path = f"/api/sa/organizations/{org.id}"
        assert (await client.patch(path, json={"feature_overrides": {"online_booking": value}})).status_code == 200
        assert (await client.get(path)).json()["features"]["online_booking"] is value
        assert (await client.get(url)).status_code == (200 if value else 403)
    await authorize(client, make_user, org)
    assert not (await client.get("/api/admin/subscription")).json()["features"]["online_booking"]
    for res in [await client.get("/api/admin/bookings"), await client.post(url, json=body)]:
        assert res.status_code == 403 and res.json()["detail"]["feature"] == "online_booking"


async def test_booking_slots(client, db_session, make_user, make_organization):
    org = await make_organization()
    q = await _make_queue(db_session, org)
    url, at, body = target(org, q)
    assert not (await client.get(url)).json()["queues"]
    await authorize(client, make_user, org)
    settings = dict(booking_enabled=True, booking_slot_minutes=20, booking_max_per_slot=2, booking_horizon_days=2)
    assert (await client.patch(f"/api/admin/bookings/settings/{q.id}", json=settings)).status_code == 200
    db_session.add(QueueSchedule(queue_id=q.id, weekday=at.weekday(), opens_at=time(10), closes_at=time(10, 45)))
    await db_session.commit()
    endpoint = f"{url}/slots?queue_id={q.id}&date="
    assert len((await client.get(endpoint + str(at.date()))).json()) == 2
    assert not (await client.get(endpoint + str(at.date()+timedelta(days=1)))).json()
    assert [(await client.post(url, json=body)).status_code for _ in range(3)] == [201, 201, 409]
    assert len((await client.get(endpoint + str(at.date()))).json()) == 1


@pytest.mark.parametrize("staff", [None, UserRole.org_admin, UserRole.registrar])
async def test_arrival(staff, client, db_session, make_user, make_organization, monkeypatch):
    org = await make_organization()
    q = await _make_queue(db_session, org, booking_enabled=True)
    url, at, body = target(org, q)
    data = (await client.post(url, json=body)).json()
    link = "/api/public/bookings/" + data["id"]
    token = {"X-Booking-Token": data["token"]}
    assert (await client.get(link)).status_code == 404
    assert (await client.post(link + "/check-in", headers=token)).status_code == 409
    monkeypatch.setattr(bookings, "utcnow", lambda: at - timedelta(minutes=30))
    notify = AsyncMock()
    monkeypatch.setattr(bookings, "publish_event", notify)
    if staff:
        user, password = await make_user(email="desk@test.org", role=staff, organization_id=org.id)
        await login(client, user.email, password)
        if staff == UserRole.registrar:
            assert (await client.get("/api/admin/bookings")).status_code == 403
            assert (await client.get("/api/admin/bookings/settings")).status_code == 403
            assert (await client.post("/api/admin/bookings/" + data["id"] + "/cancel")).status_code == 403
        first = await client.post("/api/admin/bookings/" + data["id"] + "/check-in")
    else:
        first = await client.post(link + "/check-in", headers=token)
    assert first.status_code == 200, first.text
    repeated = (await client.post(link + "/check-in", headers=token)).json()
    assert first.json()["ticket_id"] == repeated["ticket_id"]
    ticket = (await db_session.scalars(select(Ticket).where(Ticket.queue_id == q.id))).one()
    assert ticket.priority == 1 and ticket.client_id
    assert (await client.get("/api/public/tickets/" + str(ticket.id))).status_code == 200
    notify.assert_awaited_once()


async def test_cancel_and_expiry(client, db_session, make_user, make_organization, monkeypatch):
    org = await make_organization()
    q = await _make_queue(db_session, org, booking_enabled=True)
    url, at, body = target(org, q)
    await authorize(client, make_user, org)
    for scope in ("public", "admin"):
        b = (await client.post(url, json=body)).json()
        path = f"/api/{scope}/bookings/{b['id']}/cancel"
        assert (await client.post(path, params={"token": b["token"]})).json()["status"] == "cancelled"
    data = (await client.post(url, json=body)).json()
    listed = (await client.get(f"/api/admin/bookings?date={at.date()}&queue_id={q.id}")).json()["items"]
    assert len(listed) == 3 and all("access_token" not in row for row in listed)
    monkeypatch.setattr(bookings, "utcnow", lambda: at + timedelta(minutes=46))
    path = "/api/public/bookings/" + data["id"]
    headers = {"X-Booking-Token": data["token"]}
    assert (await client.get(path, headers=headers)).json()["status"] == "expired"
    assert (await client.post(path+"/check-in", headers=headers)).status_code == 409


async def test_booking_race():
    async with async_session_factory() as db:
        org = Organization(plan=Plan.pro, name="Race", slug=str(uuid4()), default_language=Language.ru)
        db.add(org)
        await db.flush()
        q = await _make_queue(db, org, booking_enabled=True)
        url, _, payload = target(org, q)

    async def post():
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as http:
            return (await http.post(url, json=payload)).status_code

    try:
        assert sorted(await asyncio.gather(post(), post())) == [201, 409]
    finally:
        async with async_session_factory.begin() as db:
            await db.execute(delete(Queue).where(Queue.id == q.id))
            await db.execute(delete(Organization).where(Organization.id == org.id))


async def test_no_cross_org_and_revoke_module(client, db_session, make_user, make_organization):
    org = await make_organization()
    q = await _make_queue(db_session, org, booking_enabled=True)
    url, _, body = target(org, q)
    data = (await client.post(url, json=body)).json()
    other = await make_organization(name="Other")
    await authorize(client, make_user, other)
    for action in ["cancel", "check-in"]:
        assert (await client.post(f"/api/admin/bookings/{data['id']}/{action}")).status_code == 404
    assert (await client.post(f"/api/public/orgs/{other.slug}/booking", json=body)).status_code == 404
    org.feature_overrides = {"online_booking": False}
    await db_session.commit()
    path = "/api/public/bookings/" + data["id"]
    for action in ["", "/cancel", "/check-in"]:
        res = await client.request("POST" if action else "GET", path + action, params={"token":data["token"]})
        assert res.status_code == 403


async def test_local_default_hours_and_cutoff(client, db_session, make_organization, monkeypatch):
    org = await make_organization(timezone="Asia/Almaty")
    q = await _make_queue(db_session, org, booking_enabled=True)
    url, at, body = target(org, q)
    monkeypatch.setattr(bookings, "utcnow", lambda: at)
    monkeypatch.setattr(booking_api, "utcnow", lambda: at)
    free = (await client.get(f"{url}/slots?queue_id={q.id}&date={at.date()}")).json()
    assert len(free) == 31
    assert (await client.post(url, json=body)).status_code == 409
