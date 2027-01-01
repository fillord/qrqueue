import uuid

import pytest

from app.models.enums import Plan
from app.models.tv_screen import TVScreen
from app.plans import get_effective_entitlements
from tests.test_control_plane import authorize
from tests.test_tv import _make_queue


@pytest.mark.parametrize("plan", list(Plan))
async def test_poster_voice_entitlements(client, db_session, make_user, make_organization, plan):
    org = await make_organization(plan=plan)
    default = plan != Plan.basic
    features = ["qr_poster", "tv_voice_studio"]
    assert all(getattr(get_effective_entitlements(org), k) is default for k in features)
    device = str(uuid.uuid4())
    db_session.add(TVScreen(organization_id=org.id, name="Hall", device_token=device, language=org.default_language))
    await db_session.commit()
    await authorize(client, make_user)
    url = f"/api/sa/organizations/{org.id}"
    for value in (None, not default):
        response = await client.patch(url, json={"feature_overrides": dict.fromkeys(features, value)})
        assert response.status_code == 200, response.text
        expected = default if value is None else value
        sa = (await client.get(url)).json()
        assert all(sa["features"][k] is expected for k in features)
        tv = await client.get("/api/tv/state", headers={"X-Device-Token": device})
        assert tv.status_code == 200 and tv.json()["tv_voice_studio"] is expected
    await authorize(client, make_user, org)
    data = (await client.get("/api/admin/subscription")).json()
    for key in features:
        assert data["features"][key] is not default
        assert (key in data["active_modules"]) is not default
    assert (await client.get("/api/admin/organization/qr-poster")).status_code == (403 if default else 200)


async def test_poster_scan_scoping_and_revocation(client, db_session, make_user, make_organization):
    org = await make_organization(plan=Plan.pro)
    first = await _make_queue(db_session, org)
    other = await _make_queue(db_session, org, ticket_prefix="B")
    await _make_queue(db_session, org, ticket_prefix="C", is_active=False)
    await _make_queue(db_session, await make_organization())
    await authorize(client, make_user, org)
    config = (await client.get("/api/admin/organization/qr-poster")).json()
    entries = {q["id"]: q["token"] for q in config["queues"]}
    assert set(entries) == {str(first.id), str(other.id)}
    token = entries[str(first.id)]
    options = "/api/public/scan-options"
    scan = "/api/public/scan"
    assert len((await client.post(options, json={"token": config["token"]})).json()["queues"]) == 2
    assert len((await client.post(options, json={"token": token})).json()["queues"]) == 1
    assert (await client.post(options, json={"token": token + "xx"})).status_code == 422
    assert (await client.post(scan, json={"token": token, "queue_id": str(other.id)})).status_code == 422
    assert (await client.post(scan, json={"token": token, "queue_id": str(first.id)})).status_code == 201
    org.feature_overrides = {"qr_poster": False}
    await db_session.commit()
    assert (await client.post(options, json={"token": token})).status_code == 422
    assert (await client.post(scan, json={"token": config["token"], "queue_id": str(other.id)})).status_code == 422
