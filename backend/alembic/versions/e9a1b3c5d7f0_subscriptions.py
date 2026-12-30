"""Separate plan entitlements from subscription lifecycle."""
from alembic import op
import sqlalchemy as sa

revision = "e9a1b3c5d7f0"
down_revision = "d8f0a2b4c6e9"
branch_labels = depends_on = None


def upgrade():
    op.execute("ALTER TYPE plan ADD VALUE IF NOT EXISTS 'enterprise'")
    for column in (
        sa.Column("subscription_status", sa.String(10), nullable=False, server_default="active"),
        sa.Column("digest_enabled", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("digest_chat_id", sa.String(32)),
        sa.Column("digest_time", sa.String(5), nullable=False, server_default="18:00"),
        sa.Column("digest_last_sent_date", sa.Date()),
    ):
        op.add_column("organizations", column)
    op.create_check_constraint("ck_subscription_status", "organizations",
                               "subscription_status IN ('active','trial','expired')")


def downgrade():
    raise RuntimeError("Subscription history and plan values require a verified restore or fix forward")
