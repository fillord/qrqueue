import uuid
import asyncpg
from sqlalchemy.engine import make_url

from app.config import settings
from tests.test_attendance_department_migration import migrate


async def test_legacy_admin_permissions_migration_preserves_all_user_data():
    database = f'queue_modules_migration_{uuid.uuid4().hex}'
    original = make_url(settings.database_url).set(drivername='postgresql')
    admin = await asyncpg.connect(original.render_as_string(hide_password=False))
    connection = None
    created = False
    try:
        await admin.execute(f'CREATE DATABASE "{database}"')
        created = True
        target = original.set(database=database)
        await migrate(target, 'a5c7e9f1b3d6')
        connection = await asyncpg.connect(target.render_as_string(hide_password=False))
        for index, role in enumerate(['org_admin', 'org_admin', 'superadmin', 'operator', 'registrar']):
            await connection.execute("""INSERT INTO users(id,email,password_hash,full_name,role,is_active,auth_version,deleted_at)
                VALUES ($1,$2,'unchanged-password-hash','Legacy user',$3,$4,7,$5)""",
                uuid.uuid4(), f'legacy-{index}@example.com', role, index != 1,
                await connection.fetchval('SELECT now()') if index == 1 else None)
        before = [dict(row) for row in await connection.fetch('SELECT * FROM users ORDER BY id')]
        await migrate(target, 'b6d8f0a2c4e7')
        after = [dict(row) for row in await connection.fetch('SELECT * FROM users ORDER BY id')]
        assert [{key: value for key, value in row.items() if key != 'admin_modules'} for row in after] == before
        assert all(row['admin_modules'] == ['attendance', 'tv', 'queues'] for row in after)
        await connection.execute("UPDATE users SET admin_modules=ARRAY[]::text[] WHERE id=$1", after[0]['id'])
        assert await connection.fetchval('SELECT admin_modules FROM users WHERE id=$1', after[0]['id']) == []
        for invalid in [['wrong'], [None]]:
            try:
                await connection.execute('UPDATE users SET admin_modules=$1 WHERE id=$2', invalid, after[0]['id'])
            except asyncpg.CheckViolationError:
                pass
            else:
                raise AssertionError('Database must reject invalid modules')
    finally:
        if connection is not None:
            await connection.close()
        if created:
            await admin.execute(f'DROP DATABASE "{database}" WITH (FORCE)')
        await admin.close()
