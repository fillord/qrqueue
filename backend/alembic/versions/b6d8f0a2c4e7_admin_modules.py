"""Individual organization administrator module permissions."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "b6d8f0a2c4e7"
down_revision = "a5c7e9f1b3d6"
branch_labels = None
depends_on = None


def upgrade():
    # Preserve full access for existing administrators, including archived ones.
    op.add_column("users", sa.Column("admin_modules", postgresql.ARRAY(sa.Text()),
        nullable=False, server_default=sa.text("ARRAY['attendance','tv','queues']::text[]")))
    op.create_check_constraint("ck_users_admin_modules", "users",
        "admin_modules <@ ARRAY['attendance','tv','queues']::text[] "
        "AND array_position(admin_modules, NULL) IS NULL")


def downgrade():
    # Dropping restrictions would silently grant all modules to restricted admins.
    raise RuntimeError("Permission downgrade requires an explicit access review; fix forward")
