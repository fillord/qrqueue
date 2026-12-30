"""The per-tenant flag applies even to valid staff sessions and previously issued devices."""
import uuid

from app.models.enums import UserRole
from tests.test_attendance import pair_kiosk, kiosk_capture_payload, phone_capture_payload
from tests.utils import login


def assert_disabled(response):
    assert response.status_code == 403, (response.request.url, response.text)
    assert response.json()["detail"] == {
        "code": "hr_disabled", "message": "HR module is disabled for this organization",
    }


async def test_disabled_hr_blocks_admin_reads_writes_and_exports(client, make_organization, make_user):
    org = await make_organization()
    other = await make_organization(hr_enabled=True)
    admin, password = await make_user(email="hr-off@example.com", role=UserRole.org_admin, organization_id=org.id)
    await login(client, admin.email, password)
    root = "/api/attendance/admin/"
    for path in ("employees", "employees/template", "events", "kiosks", "settings", "departments",
                 "report?date_from=2026-01-01&date_to=2026-01-31", "stats",
                 "calendar?month=2026-01", "timesheet.xlsx?month=2026-01", f"employees?organization_id={other.id}"):
        assert_disabled(await client.get(root + path))
    employee = str(uuid.uuid4())
    for path, payload in [
        ("events", {"employee_id": employee, "kind": "in", "occurred_at": "2026-01-01T08:00:00Z", "reason": "manual"}),
        ("calendar", {"employee_id": employee, "kind": "off", "date_from": "2026-01-01",
                      "date_to": "2026-01-01", "reason": "holiday"}),
        ("departments", {"name": "Sales"}), ("kiosks", {"name": "Hall"}),
        (f"employees/{employee}/telegram", {}), ("settings/rotate-enrollment-qr", {}),
    ]:
        assert_disabled(await client.post(root + path, json=payload))
    assert_disabled(await client.patch(root + "settings", json={"enrollment_enabled": True}))
    assert_disabled(await client.delete(root + "employees/" + employee))
    assert (await client.get("/api/admin/queues")).status_code == 200


async def test_toggle_checks_superadmin_scope_and_existing_kiosk_and_phone_tokens(client, make_organization, make_user):
    org = await make_organization(hr_enabled=True)
    admin, password = await make_user(email="hr-kiosk@example.com", role=UserRole.org_admin, organization_id=org.id)
    await login(client, admin.email, password)
    root = "/api/attendance/"
    _, headers = await pair_kiosk(client)
    code = (await client.post(root + "admin/kiosks", json={"name": "Lobby"})).json()["pairing_code"]
    qr = (await client.get(root + "kiosk/qr", headers=headers)).json()["token"]
    session = (await client.get(root + "phone/context", params={"token": qr})).json()["session_token"]
    enroll = (await client.get(root + "admin/settings")).json()["enrollment_token"]
    sa, password = await make_user(email="hr-toggle@example.com", role=UserRole.superadmin)
    await login(client, sa.email, password)
    switch = f"/api/sa/organizations/{org.id}"
    settings = root + f"admin/settings?organization_id={org.id}"
    assert (await client.patch(switch, json={"hr_enabled": False})).status_code == 200
    assert_disabled(await client.get(settings))
    assert_disabled(await client.post(root + "kiosk/pair", json={"code": code}))
    for path in ("state", "qr", "enrollment-qr"):
        assert_disabled(await client.get(root + "kiosk/" + path, headers=headers))
    assert_disabled(await client.post(root + "kiosk/mark", json=kiosk_capture_payload(), headers=headers))
    assert_disabled(await client.get(root + "phone/context", params={"token": qr}))
    assert_disabled(await client.post(root + "phone/mark", json=phone_capture_payload(session, "1234")))
    assert_disabled(await client.get(root + "enroll/context", params={"token": enroll}))
    assert_disabled(await client.post(root + "enroll/submit", json={
        **phone_capture_payload(enroll, "1234"), "consent_confirmed": True,
    }))
    assert (await client.patch(switch, json={"hr_enabled": True})).status_code == 200
    assert (await client.get(settings)).status_code == 200
    assert (await client.get(root + "kiosk/state", headers=headers)).status_code == 200
