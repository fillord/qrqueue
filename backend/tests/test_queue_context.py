import asyncio
import uuid
from datetime import datetime, timezone

from httpx_ws import aconnect_ws

from app.db import async_session_factory
from app.models.enums import CabinetStatus, UserRole
from app.models.ticket import Ticket
from tests.test_queue_kiosk import setup
from tests.test_wait_estimate import _make_served_ticket
from tests.test_ws_routes import (
    _assign_operator, _make_cabinet, _make_client_row, _make_organization_real,
    _make_queue, _make_ticket, _make_user_real,
)
from tests.utils import login, ws_client

BRAND = {"brand_color": "#4347CA", "logo_url": "/clinic.svg"}


async def test_hr_default_and_superadmin_toggle_are_per_organization(client, make_user, make_organization):
    sa, password = await make_user(email="hr-sa@example.com", role=UserRole.superadmin)
    await login(client, sa.email, password)
    created = (await client.post("/api/sa/organizations", json={"name": "Fresh"})).json()
    assert created["hr_enabled"] is False
    other = await make_organization(name="Other")
    url = f"/api/sa/organizations/{created['id']}"
    for flag in (True, False, True):
        response = await client.patch(url, json={"hr_enabled": flag, **BRAND})
        assert response.status_code == 200, response.text
        assert response.json()["hr_enabled"] is flag
        assert not other.hr_enabled
    assert (await client.patch(url, json={"hr_enabled": None})).status_code == 422
    for role in (UserRole.registrar, UserRole.org_admin):
        user, password = await make_user(email=f"hr-{role.value}@example.com", role=role,
                                         organization_id=uuid.UUID(created["id"]))
        await login(client, user.email, password)
        me = (await client.get("/api/auth/me")).json()
        assert dict(BRAND, hr_enabled=True).items() <= me.items()
        assert (await client.patch(url, json={"hr_enabled": False})).status_code == 403
    assert (await client.patch("/api/admin/organization", json={"hr_enabled": False})).status_code == 422


async def test_kiosk_estimate_uses_active_capacity_and_queue_history(client, db_session, make_user, make_organization):
    org, queue, _, _, _, headers = await setup(client, db_session, make_user, make_organization)
    org.brand_color, org.logo_url = BRAND.values()
    room = await _make_cabinet(db_session, org, queue)
    room.status = CabinetStatus.free
    await _make_ticket(db_session, org, queue)
    url = "/api/queue-kiosk/state"
    initial = (await client.get(url, headers=headers)).json()
    assert BRAND.items() <= initial.items()
    assert initial["queues"][0]["waiting_count"] == 1
    assert initial["queues"][0]["estimated_wait_seconds"] is None
    for i in range(5):
        await _make_served_ticket(db_session, org, queue, number=2+i, duration_seconds=180,
                                  finished_at=datetime.now(timezone.utc))
    refreshed = (await client.get(url, headers=headers)).json()
    assert refreshed["queues"][0]["estimated_wait_seconds"] == 360


async def test_branded_ticket_and_operator_snapshots_match_rest_and_actual_start(ws_manager_running):
    run = uuid.uuid4().hex[:8]
    email = f"brand-{run}@example.com"
    async with async_session_factory() as db:
        org = await _make_organization_real(db, f"Brand {run}")
        org.brand_color, org.logo_url = BRAND.values()
        queue = await _make_queue(db, org)
        cabinet = await _make_cabinet(db, org, queue)
        operator = await _make_user_real(db, email=email, role=UserRole.operator, organization_id=org.id)
        await _assign_operator(db, cabinet, operator)
        owner = await _make_client_row(db)
        ticket = await _make_ticket(db, org, queue, client=owner)
        cabinet_id, ticket_id, owner_id = cabinet.id, ticket.id, owner.id

    async with ws_client() as client:
        await login(client, email, "test-pass-1234")
        assert (await client.post(f"/api/operator/cabinets/{cabinet_id}/select")).status_code == 200
        operator_state = (await client.get("/api/operator/queue")).json()
        assert dict(BRAND, hr_enabled=False).items() <= operator_state.items()
        async with aconnect_ws("/ws/operator", client) as ws:
            assert await asyncio.wait_for(ws.receive_json(), 5) == operator_state
        client.cookies.set("qc", str(owner_id))
        url = f"/api/public/tickets/{ticket_id}"
        waiting = (await client.get(url)).json()
        assert BRAND.items() <= waiting.items() and waiting["started_at"] is None
        assert (await client.post("/api/operator/call-next")).status_code == 200
        assert (await client.post(f"/api/operator/tickets/{ticket_id}/start")).status_code == 200
        serving = (await client.get(url)).json()
        async with async_session_factory() as db:
            assert datetime.fromisoformat(serving["started_at"]) == (await db.get(Ticket, ticket_id)).serving_started_at
        async with aconnect_ws(f"/ws/ticket/{ticket_id}", client) as ws:
            assert await asyncio.wait_for(ws.receive_json(), 5) == serving
