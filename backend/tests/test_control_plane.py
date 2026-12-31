import asyncio
from datetime import timedelta
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from fastapi import HTTPException
from sqlalchemy import delete
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.api import announcements
from app.clock import utcnow
from app.db import async_session_factory
from app.models.cabinet import Cabinet
from app.models.enums import Language, Plan, UserRole
from app.models.organization import Organization
from app.plans import check_creation, get_effective_entitlements
from tests.utils import login


async def authorize(client, make_user, org=None):
    user, password = await make_user(email=f"{uuid4()}@example.com",
                                     role=UserRole.org_admin if org else UserRole.superadmin,
                                     organization_id=org.id if org else None)
    await login(client, user.email, password)


async def test_control_plane(client, make_user, make_organization):
    org = await make_organization(plan=Plan.basic)
    await authorize(client, make_user)
    url = f"/api/sa/organizations/{org.id}"
    for changes in ({"limit_overrides": {"max_queues": -2}}, {"feature_overrides": {"hr_enabled": True}},
                    {"feature_overrides": {"kiosk": 1}}):
        assert (await client.patch(url, json=changes)).status_code == 422
    changes = dict(limit_overrides={"max_cabinets": 0, "max_operators": -1}, hr_enabled=True,
                   feature_overrides={"kiosk": True, "telegram_digest": True},
                   subscription_ends_at=(utcnow()+timedelta(days=3)).isoformat())
    assert (await client.patch(url, json=changes)).status_code == 200
    data = (await client.get(url)).json()
    assert data["limits"]["max_operators"] is None and data["features"]["kiosk_enabled"]
    assert data["hr_enabled"] and data["hr"]["employees"] == 0
    for role in ("operator", "org_admin"):
        user = (await client.post(url+"/users", json=dict(email=role+"@example.com", full_name="New user",
                                                         role=role, password="test-user-12345"))).json()
        path = url+"/users/"+user["id"]
        assert not (await client.patch(path, json={"password": "changed-pass-123", "is_active": False})).json()["is_active"]
        assert (await client.patch(path, json={"is_active": True})).json()["is_active"]
    assert len((await client.get(url)).json()["users"]) == 2
    await authorize(client, make_user, org)
    assert (await client.get(url)).status_code == 403
    data = (await client.get("/api/admin/subscription")).json()
    assert data["days_remaining"] == 3 and data["has_custom_overrides"] and data["usage"]["operators"] == 1
    assert (await client.post("/api/admin/cabinets", json={"label": "Room"})).json()["detail"]["limit"] == 0


async def test_archive_slug(client, make_user, make_organization):
    org = await make_organization()
    await authorize(client, make_user)
    url = f"/api/sa/organizations/{org.id}"
    assert (await client.delete(url)).status_code == 422
    for slug, code in [(org.slug+" ", 422), (org.slug, 204)]:
        assert (await client.request("DELETE", url, json={"confirm_slug": slug})).status_code == code


async def test_base_and_overrides(make_organization):
    org = await make_organization(plan=Plan.pro, feature_overrides={"custom_branding": False, "kiosk": None})
    rights = get_effective_entitlements(org)
    assert rights.max_cabinets == 25 and not rights.custom_branding and rights.kiosk_enabled


async def test_cabinet_race():
    async with async_session_factory.begin() as db:
        org = Organization(plan=Plan.basic, name="Race", slug=str(uuid4()), default_language=Language.ru,
                           limit_overrides={"max_cabinets": 1})
        db.add(org)

    async def create():
        try:
            async with async_session_factory.begin() as db:
                await check_creation(db, org.id, "cabinets")
                await asyncio.sleep(.05)
                db.add(Cabinet(organization_id=org.id, label="One"))
            return 201
        except HTTPException as error:
            assert error.detail["code"] == "plan_limit_reached"
            return error.status_code

    try:
        assert sorted(await asyncio.gather(create(), create())) == [201, 403]
    finally:
        async with async_session_factory.begin() as db:
            await db.execute(delete(Cabinet).where(Cabinet.organization_id == org.id))
            await db.execute(delete(Organization).where(Organization.id == org.id))


async def test_announcements(client, make_user, make_organization, db_session, monkeypatch):
    org = await make_organization(digest_chat_id="123")
    other = await make_organization(name="Second", digest_chat_id="456")
    await authorize(client, make_user)
    monkeypatch.setattr(announcements, "async_session_factory", async_sessionmaker(
        db_session.bind, expire_on_commit=False, join_transaction_mode="create_savepoint"))
    send = AsyncMock(side_effect=[True, OSError(), True])
    monkeypatch.setattr(announcements.telegram, "send_message", send)
    url = "/api/sa/announcements"
    inbox = "/api/admin/announcements"
    async def post(**kw):
        res = await client.post(url, json=dict(title="Hello", body="News", **kw))
        assert res.status_code == 201
        return res.json()["id"]
    public = await post(send_telegram=True)
    private = await post(target_organization_id=str(org.id), send_telegram=True)
    assert send.await_count == 3 and send.await_args.args[0] == 123
    await post(expires_at=(utcnow()-timedelta(seconds=5)).isoformat())
    hidden = await post()
    assert (await client.patch(url+"/"+hidden, json={"is_active": False})).status_code == 200
    await authorize(client, make_user, other)
    assert (await client.get(url)).status_code == 403
    assert [n["id"] for n in (await client.get(inbox)).json()] == [public]
    path = inbox+"/"+private+"/read"
    assert (await client.post(path)).status_code == 404
    await authorize(client, make_user, org)
    for _ in range(2):
        assert (await client.post(path)).status_code == 204
    assert {n["id"]: n["is_read"] for n in (await client.get(inbox)).json()} == {private: True, public: False}
    await authorize(client, make_user)
    data = {n["id"]: n for n in (await client.get(url)).json()}
    assert data[private]["read_count"] == data[private]["telegram_sent_count"] == data[public]["telegram_sent_count"] == 1
    assert (await client.delete(url+"/"+private)).status_code == 204


async def test_term_and_module_switches(client, make_user, make_organization):
    org = await make_organization(plan=Plan.pro, brand_color="#123456", logo_url="/logo.svg")
    await authorize(client, make_user)
    url = f"/api/sa/organizations/{org.id}"
    end = (utcnow()-timedelta(hours=1)).isoformat()
    payload = dict(locale="kk", subscription_ends_at=end,
                   feature_overrides={"custom_branding": False, "advanced_analytics": False})
    assert (await client.patch(url, json=payload)).status_code == 200
    assert org.public_brand == {"brand_color": None, "logo_url": None}
    assert (await client.get(url)).json()["effective_status"] == "expired"
    assert (await client.patch(url, json={"subscription_ends_at": None, "feature_overrides": None})).status_code == 200
    assert org.public_brand["brand_color"] == "#123456"
    await authorize(client, make_user, org)
    data = (await client.get("/api/admin/subscription")).json()
    assert not data["has_custom_overrides"] and data["days_remaining"] is None
    assert data["subscription_status"] == "active" and "custom_branding" in data["active_modules"]
