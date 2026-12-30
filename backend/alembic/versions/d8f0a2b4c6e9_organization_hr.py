"""Preserve HR visibility for existing organizations, opt new tenants in explicitly."""
from alembic import op
import sqlalchemy as sa

revision = "d8f0a2b4c6e9"
down_revision = "c7e9a1b3d5f8"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("organizations", sa.Column(
        "hr_enabled", sa.Boolean(), nullable=False, server_default=sa.false()
    ))
    # Before this rollout all tenants could use attendance, subject to admin grants.
    op.execute("UPDATE organizations SET hr_enabled = TRUE")


def downgrade():
    raise RuntimeError("Removing organization HR settings requires an access review; fix forward")
