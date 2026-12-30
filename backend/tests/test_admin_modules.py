import itertools
import uuid
from types import SimpleNamespace

import pytest
from sqlalchemy import select
from fastapi.routing import APIRoute

from app.api.deps import current_admin
from app.main import app
from app.models.audit_log import AuditLog
from app.models.enums import UserRole
from app.models.user import User
from app.permissions import ADMIN_MODULES, admin_api_modules, full_admin, admin_page_allowed
from app.assistant_catalog import catalog_text
from tests.utils import login


COMBINATIONS = [list(items) for count in range(4) for items in itertools.combinations(ADMIN_MODULES, count)]


@pytest.mark.parametrize("modules", COMBINATIONS)
async def test_individual_module_read_write_matrix(client, db_session, make_user, make_organization, modules):
    org = await make_organization(hr_enabled=True)
    user, password = await make_user(email='module-matrix@example.com', role=UserRole.org_admin, organization_id=org.id)
    user.admin_modules = modules
    await db_session.commit()
    await login(client, user.email, password)
    assert (await client.get('/api/auth/me')).json()['admin_modules'] == modules
    for path, module in [('/api/attendance/admin/departments', 'attendance'),
                         ('/api/admin/departments', 'tv'), ('/api/admin/queues', 'queues')]:
        response = await client.get(path)
        assert response.status_code == (200 if module in modules else 403), response.text
        payload = {'name': 'Module test', **({'ticket_prefix': 'M'} if module == 'queues' else {})}
        response = await client.post(path, json=payload)
        assert response.status_code == (201 if module in modules else 403), response.text
    for path in ['/api/admin/home', '/api/admin/problems', '/api/admin/audit-logs']:
        assert (await client.get(path)).status_code == (200 if len(modules) == 3 else 403)
    assert (await client.patch('/api/admin/organization', json={'name': 'Changed'})).status_code == (200 if len(modules) == 3 else 403)
    assert (await client.get('/api/admin/tv-screens')).status_code == (200 if {'tv', 'queues'} & set(modules) else 403)
    assert (await client.get('/api/admin/tv-options')).status_code == (200 if {'tv', 'queues'} & set(modules) else 403)
    for path in ['/api/admin/users', '/api/admin/cabinets', '/api/admin/queue-kiosks',
                 '/api/admin/daily-report', '/api/admin/analytics?from=2026-10-01&to=2026-10-02']:
        assert (await client.get(path)).status_code == (200 if 'queues' in modules else 403)
    assert (await client.get('/api/admin/tv-media')).status_code == (200 if 'tv' in modules else 403)


async def test_queue_module_manages_only_queue_boards_and_tenant_isolation(client, db_session, make_user, make_organization):
    org, other = await make_organization(), await make_organization()
    sa, password = await make_user(email='board-sa@example.com', role=UserRole.superadmin)
    await login(client, sa.email, password)
    screens = {}
    for mode in ['queue', 'schedule', 'media']:
        response = await client.post(f'/api/admin/tv-screens?organization_id={org.id}', json={'name': mode, 'display_mode': mode})
        assert response.status_code == 201, response.text
        screens[mode] = response.json()['id']
        if mode == 'queue':
            assert (await client.post('/api/tv/pair', json={'code': response.json()['pairing_code']})).status_code == 200
    foreign = (await client.post(f'/api/admin/tv-screens?organization_id={other.id}', json={'name': 'Other'})).json()['id']
    admin, password = await make_user(email='board-admin@example.com', role=UserRole.org_admin, organization_id=org.id)
    admin.admin_modules = ['queues']
    await db_session.commit()
    await login(client, admin.email, password)
    assert [item['id'] for item in (await client.get('/api/admin/tv-screens')).json()] == [screens['queue']]
    assert (await client.get(f'/api/admin/tv-screens/{screens["queue"]}/preview')).status_code == 200
    assert (await client.post('/api/admin/tv-screens', json={'name': 'Queue board'})).status_code == 201
    for mode in ['schedule', 'media']:
        assert (await client.post('/api/admin/tv-screens', json={'name': mode, 'display_mode': mode})).status_code == 403
        assert (await client.patch(f'/api/admin/tv-screens/{screens["queue"]}', json={'display_mode': mode})).status_code == 403
        for method, suffix, payload in [('GET', '/preview', None), ('POST', '/unpair', None), ('DELETE', '', None), ('PATCH', '', {'name': 'Forbidden'})]:
            assert (await client.request(method, f'/api/admin/tv-screens/{screens[mode]}{suffix}', json=payload)).status_code == 403
    for payload in [{'ads_enabled': True}, {'selected_media_ids': [str(uuid.uuid4())]}, {'selected_department_ids': [str(uuid.uuid4())]}]:
        assert (await client.patch(f'/api/admin/tv-screens/{screens["queue"]}', json=payload)).status_code == 403
    assert (await client.get(f'/api/admin/tv-screens/{foreign}/preview')).status_code == 404
    assert (await client.patch(f'/api/admin/tv-screens/{screens["queue"]}', json={'name': 'Queue screen'})).status_code == 200
    assert (await client.post(f'/api/admin/tv-screens/{screens["queue"]}/unpair')).status_code == 200
    assert (await client.delete(f'/api/admin/tv-screens/{screens["queue"]}')).status_code == 204


async def test_tv_only_catalog_is_minimal_and_cannot_manage_queue_staff(client, db_session, make_user, make_organization):
    org = await make_organization()
    admin, password = await make_user(email='tv-admin@example.com', role=UserRole.org_admin, organization_id=org.id)
    await login(client, admin.email, password)
    queue = (await client.post('/api/admin/queues', json={'name': 'Queue', 'ticket_prefix': 'T'})).json()['id']
    await client.post('/api/admin/cabinets', json={'label': 'Room', 'queue_id': queue})
    admin.admin_modules = ['tv']
    await db_session.commit()  # DB-loaded grants enforce restrictions even without session revocation.
    options = (await client.get('/api/admin/tv-options')).json()
    assert set(options['queues'][0]) == {'id', 'name'}
    assert set(options['cabinets'][0]) == {'id', 'label', 'queue_id'}
    response = await client.post('/api/admin/tv-screens', json={'name': 'TV', 'queue_id': queue})
    assert response.status_code == 201, response.text
    assert (await client.patch(f'/api/admin/queues/{queue}', json={'name': 'No'})).status_code == 403
    assert (await client.post('/api/admin/users', json={'email': 'no@example.com', 'password': 'test-password', 'full_name': 'No', 'role': 'operator'})).status_code == 403


async def test_superadmin_grants_audits_and_revokes_existing_session(client, db_session, make_user, make_organization):
    org = await make_organization()
    sa, sa_password = await make_user(email='grants-sa@example.com', role=UserRole.superadmin)
    await login(client, sa.email, sa_password)
    created = await client.post(f'/api/sa/organizations/{org.id}/admins', json={
        'email': 'limited@example.com', 'password': 'test-password', 'full_name': 'Limited', 'admin_modules': ['attendance']})
    assert created.status_code == 201, created.text
    admin_id = created.json()['id']
    assert created.json()['admin_modules'] == ['attendance']
    await login(client, 'limited@example.com', 'test-password')
    old_cookie = client.cookies.get('access_token')
    assert (await client.patch(f'/api/sa/organizations/{org.id}/admins/{admin_id}', json={'admin_modules': ['queues']})).status_code == 403
    # Own profile cannot elevate grants, even if an unknown field is submitted.
    assert (await client.patch('/api/auth/me/name', json={'full_name': 'Still limited', 'admin_modules': list(ADMIN_MODULES)})).status_code == 200
    assert (await client.get('/api/auth/me')).json()['admin_modules'] == ['attendance']
    await login(client, sa.email, sa_password)
    updated = await client.patch(f'/api/sa/organizations/{org.id}/admins/{admin_id}', json={'admin_modules': ['queues']})
    assert updated.status_code == 200, updated.text
    cookie_name = next(name for name in client.cookies.keys() if name == 'access_token')
    client.cookies.set(cookie_name, old_cookie, domain='test.local', path='/')
    assert (await client.get('/api/auth/me')).status_code == 401
    await login(client, 'limited@example.com', 'test-password')
    assert (await client.get('/api/admin/queues')).status_code == 200
    assert (await client.get('/api/attendance/admin/employees')).status_code == 403
    row = await db_session.scalar(select(AuditLog).where(AuditLog.entity_id == uuid.UUID(admin_id), AuditLog.action == 'user.updated').order_by(AuditLog.id.desc()))
    assert row.payload['admin_modules'] == ['queues']


@pytest.mark.parametrize('invalid', [None, ['unknown'], ['tv', 'tv'], ['tv', 'queues', 'attendance', 'tv']])
async def test_superadmin_validates_grants(client, make_user, make_organization, invalid):
    org = await make_organization()
    sa, password = await make_user(email='invalid-sa@example.com', role=UserRole.superadmin)
    await login(client, sa.email, password)
    assert (await client.post('/api/sa/users', json={'email': 'invalid@example.com', 'full_name': 'Invalid',
        'password': 'test-password', 'organization_id': str(org.id), 'role': 'org_admin', 'admin_modules': invalid})).status_code == 422


async def test_generic_superadmin_users_manage_modules_only_for_admins(client, make_user, make_organization):
    org = await make_organization()
    sa, password = await make_user(email='generic-sa@example.com', role=UserRole.superadmin)
    await login(client, sa.email, password)
    body = {'email': 'generic-admin@example.com', 'full_name': 'Generic', 'password': 'test-password',
            'organization_id': str(org.id), 'role': 'org_admin', 'admin_modules': ['tv']}
    created = await client.post('/api/sa/users', json=body)
    assert created.status_code == 201, created.text
    uid = created.json()['id']
    assert created.json()['admin_modules'] == ['tv']
    assert (await client.patch(f'/api/sa/users/{uid}', json={'admin_modules': []})).json()['admin_modules'] == []
    assert (await client.patch(f'/api/sa/users/{uid}', json={'role': 'operator', 'admin_modules': ['tv']})).status_code == 422
    assert (await client.patch(f'/api/sa/users/{uid}', json={'role': 'operator'})).status_code == 200
    assert (await client.patch(f'/api/sa/users/{uid}', json={'admin_modules': ['tv']})).status_code == 422
    promoted = await client.patch(f'/api/sa/users/{uid}', json={'role': 'org_admin'})
    assert promoted.json()['admin_modules'] == []


def test_every_admin_route_is_explicitly_classified_and_uses_module_guard():
    def dependencies(dependant):
        return [item.call for item in dependant.dependencies] + [call for item in dependant.dependencies for call in dependencies(item)]
    routes = [(route, '') for route in app.routes if isinstance(route, APIRoute)]
    for included in app.routes:
        if hasattr(included, 'original_router'):
            routes.extend((route, '/api') for route in included.original_router.routes if isinstance(route, APIRoute))
    checked = 0
    for route, prefix in routes:
        path = prefix + route.path
        if not (path.startswith('/api/admin/') or path.startswith('/api/attendance/admin/')):
            continue
        checked += 1
        assert current_admin in dependencies(route.dependant), path
        for method in route.methods:
            assert admin_api_modules(path, method) != (), (method, path)
    assert checked >= 90  # Do not let a framework router change silently skip this audit.
    assert admin_api_modules('/api/admin/future-unclassified', 'GET') == ()


def test_limited_assistant_catalog_honors_modules():
    user = SimpleNamespace(role=UserRole.org_admin, admin_modules=['attendance'])
    text = catalog_text('org_admin', user)
    assert '/admin/attendance/employees' in text
    assert '/admin/queues' not in text
    assert '/admin/signage' not in text
    assert not full_admin(user)
    assert not admin_page_allowed(user, '/admin/organization')
