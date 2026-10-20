"""Retain end-of-day cancellations separately from visitors who leave."""
from alembic import op

revision = "c7e9a1b3d5f8"
down_revision = "b6d8f0a2c4e7"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("ALTER TYPE ticket_status ADD VALUE IF NOT EXISTS 'expired'")


def downgrade():
    raise RuntimeError("Expired tickets are durable history; use a reviewed recovery plan or fix forward")
