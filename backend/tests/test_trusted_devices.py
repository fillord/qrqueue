from datetime import datetime, timedelta, timezone
from hashlib import sha256

import pytest
from sqlalchemy import select

from app.models.enums import UserRole
from app.models.user import TrustedDevice
from app.security import generate_totp_secret, totp_code, totp_counter
from app.services.trusted_devices import COOKIE

DEVICES = "/api/auth/trusted-devices"


async def enroll(client, make_user, db_session):
    user, password = await make_user(email="smart@example.org", role=UserRole.superadmin)
    user.totp_secret = generate_totp_secret()
    await db_session.commit()
    client.headers.update({"CF-Connecting-IP": "2001:db8::1", "X-Forwarded-For": "192.0.2.1, 192.0.2.2"})
    credentials = dict(email=user.email, password=password)
    r = await client.post("/api/auth/login", json=credentials)
    assert r.json()["reason"] == "new_device"
    r = await client.post("/api/auth/totp", json={"code": totp_code(user.totp_secret, totp_counter())})
    assert r.status_code == 200
    cookie = next(c for c in r.headers.get_list("set-cookie") if c.startswith(COOKIE))
    assert all(x in cookie for x in ("HttpOnly", "Max-Age=2592000", "SameSite=lax", "Path=/"))
    row = await db_session.scalar(select(TrustedDevice).where(TrustedDevice.user_id == user.id))
    assert row.token_hash == sha256(client.cookies[COOKIE].encode()).hexdigest()
    assert row.trusted_ip == "2001:db8::1"
    return user, credentials, row


async def test_trust_requires_password_device_and_same_ip(client, make_user, db_session):
    _, creds, row = await enroll(client, make_user, db_session)
    before = row.last_used_at
    await client.post("/api/auth/logout")
    assert (await client.post("/api/auth/login", json=dict(creds, password="wrong"))).status_code == 401
    client.headers["CF-Connecting-IP"] = "2001:0db8::1"
    assert not (await client.post("/api/auth/login", json=creds)).json()["totp_required"]
    assert (await client.get("/api/auth/me")).status_code == 200
    assert row.last_used_at > before
    await client.post("/api/auth/logout")
    client.headers["CF-Connecting-IP"] = "192.0.2.3"
    assert (await client.post("/api/auth/login", json=creds)).json()["reason"] == "new_ip"
    del client.headers["CF-Connecting-IP"]
    client.headers["X-Forwarded-For"] = "2001:db8::1, 192.0.2.2"
    assert not (await client.post("/api/auth/login", json=creds)).json()["totp_required"]
    row.expires_at = datetime.now(timezone.utc) - timedelta(seconds=1)
    await db_session.commit()
    assert (await client.post("/api/auth/login", json=creds)).json()["reason"] == "new_device"
    row.expires_at += timedelta(days=2)
    await db_session.commit()
    client.cookies.clear()
    assert (await client.post("/api/auth/login", json=creds)).json()["reason"] == "new_device"


@pytest.mark.parametrize("field", ["password_hash", "totp_secret", "is_active", "deleted_at"])
async def test_security_changes_revoke_trust(client, make_user, db_session, field):
    user, _, row = await enroll(client, make_user, db_session)
    setattr(user, field, dict(password_hash="changed", totp_secret=None, is_active=False,
                              deleted_at=datetime.now(timezone.utc))[field])
    await db_session.commit()
    await db_session.refresh(row)
    assert row.revoked_at is not None


@pytest.mark.parametrize("all_devices", [True, False])
async def test_revoke_devices(client, make_user, db_session, all_devices):
    _, creds, row = await enroll(client, make_user, db_session)
    listing = (await client.get(DEVICES)).json()
    assert len(listing) == 1 and listing[0]["is_current"] and "token_hash" not in listing[0]
    assert (await client.delete(DEVICES if all_devices else f"{DEVICES}/{row.id}")).status_code == 200
    assert (await client.get(DEVICES)).json() == []
    assert (await client.post("/api/auth/login", json=creds)).json()["reason"] == "new_device"
