from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from redis.exceptions import ConnectionError
from sqlalchemy import select

from app.config import settings
from app.models.booking import Booking
from app.models.enums import UserRole
from app.redis import redis_client
from app.security import totp_code, totp_counter
from tests.test_bookings import target
from tests.test_tv import _make_queue


@pytest.fixture(autouse=True)
def limits(monkeypatch, client):
    monkeypatch.setattr(settings, "rate_limit_enabled", True)
    client.headers["CF-Connecting-IP"] = f"2001:db8::{uuid4().int % 65535:x}"


async def test_login_network_and_pair(client):
    for i in range(60):
        email = "ONE" if i % 2 else "one"
        if i >= 11:
            email = f"other{i}"
        res = await client.post("/api/auth/login", json=dict(email=email+"@example.org", password="x"))
        assert res.status_code == (429 if i == 10 else 401)
    body = dict(email="another@example.org", password="x")
    assert (await client.post("/api/auth/login", json=body)).status_code == 429
    client.headers["CF-Connecting-IP"] = f"2001:db9::{uuid4().int % 65535:x}"
    assert (await client.post("/api/auth/login", json=body)).status_code == 401


async def test_totp_limit(client, make_user):
    user, pwd = await make_user(email="otp@example.org", role=UserRole.superadmin)
    await client.post("/api/auth/login", json=dict(email=user.email, password=pwd))
    for i in range(7):
        res = await client.post("/api/auth/totp", json={"code": "abcdef"})
        assert res.status_code == (401 if i < 6 else 429)


async def test_redis_failure_and_replay(client, make_user, monkeypatch, caplog):
    user, pwd = await make_user(email="fallback@example.org", role=UserRole.superadmin)
    def down(**kwargs):
        raise ConnectionError()
    monkeypatch.setattr(redis_client, "pipeline", down)
    monkeypatch.setattr(redis_client, "set", AsyncMock(side_effect=ConnectionError()))
    body = dict(email=user.email, password=pwd)
    step = await client.post("/api/auth/login", json=body)
    code = totp_code(step.json()["totp_setup"]["secret"], totp_counter())
    assert (await client.post("/api/auth/totp", json=dict(code=code))).status_code == 200
    assert "Rate limit unavailable" in caplog.text
    client.cookies.clear()
    await client.post("/api/auth/login", json=body)
    assert (await client.post("/api/auth/totp", json=dict(code=code))).status_code == 401


async def test_booking_consent_and_phone(client, db_session, make_organization):
    org = await make_organization()
    q = await _make_queue(db_session, org)
    q.booking_enabled = True
    await db_session.commit()
    url, _, body = target(org, q)
    body.pop("consent_accepted")
    assert (await client.post(url, json=body)).status_code == 422
    for value in [False, 1, "true", None]:
        assert (await client.post(url, json=dict(body, consent_accepted=value))).status_code == 422
    body["consent_accepted"] = True
    digits = str(uuid4().int)[-10:]
    for i in range(6):
        phone = ("8 " if i % 2 else "+7-") + digits
        response = await client.post(url, json=dict(body, visitor_phone=phone))
        assert response.status_code == (201 if not i else 409 if i < 5 else 429)
    assert 0 < int(response.headers["Retry-After"]) <= 600
    stamp = await db_session.scalar(select(Booking.consent_accepted_at).where(Booking.queue_id == q.id))
    assert stamp.tzinfo
    for i in range(5):
        assert (await client.post(url, json=body)).status_code == (429 if i == 4 else 409)


async def test_kiosk_and_public_scan_independent_limits(client, db_session, make_user, make_organization):
    from app.services.rate_limit import enforce_rate_limit
    from tests.test_queue_kiosk import setup
    from tests.test_public import _scan_token

    _, queue, _, station, _, headers = await setup(client, db_session, make_user, make_organization)
    for _ in range(19):
        await enforce_rate_limit(redis_client, scope="scan", key=client.headers["CF-Connecting-IP"], limit=20)
    for status in (201, 429):
        res = await client.post("/api/public/scan", json={"token": _scan_token(queue.id)})
        assert res.status_code == status
    for _ in range(89):
        await enforce_rate_limit(redis_client, scope="queue-kiosk-issue", key=station["id"], limit=90)
    for status in (201, 429):
        res = await client.post("/api/queue-kiosk/tickets", headers=headers,
                                json=dict(queue_id=str(queue.id), request_id=str(uuid4())))
        assert res.status_code == status


async def test_scan_when_redis_down(client, db_session, make_organization, monkeypatch):
    from tests.test_public import _make_queue, _scan_token

    queue = await _make_queue(db_session, await make_organization())

    def down(**kwargs):
        raise ConnectionError()

    monkeypatch.setattr(redis_client, "pipeline", down)
    monkeypatch.setattr(redis_client, "publish", AsyncMock(side_effect=ConnectionError()))
    res = await client.post("/api/public/scan", json={"token": _scan_token(queue.id)})
    assert res.status_code == 201


async def test_totp_shared_ip_limit(client):
    for i in range(41):
        res = await client.post("/api/auth/totp", json={"code": "123456"})
        assert res.status_code == (401 if i < 40 else 429)
