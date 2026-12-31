"""Tenant-specific terms and administrative notices."""
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB
from alembic import op

revision = "f0b2c4d6e8a1"
down_revision = "e9a1b3c5d7f0"
branch_labels = depends_on = None


def upgrade():
    for name in ("limit_overrides", "feature_overrides"):
        op.add_column("organizations", sa.Column(name, JSONB()))
    op.add_column("organizations", sa.Column("subscription_ends_at", sa.DateTime(timezone=True)))
    op.create_table(
        "system_announcements",
        sa.Column("id", sa.UUID, primary_key=True),
        sa.Column("title", sa.Text, nullable=False),
        sa.Column("body", sa.Text, nullable=False),
        sa.Column("severity", sa.Text, nullable=False),
        sa.CheckConstraint("severity IN ('info','warning','critical')", name="ck_notice_severity"),
        sa.Column("target_organization_id", sa.UUID, sa.ForeignKey("organizations.id", ondelete="CASCADE")),
        sa.Column("send_telegram", sa.Boolean, nullable=False, server_default=sa.false()),
        sa.Column("telegram_sent_count", sa.Integer, nullable=False, server_default="0"),
        sa.Column("is_active", sa.Boolean, nullable=False, server_default=sa.true()),
        sa.Column("expires_at", sa.DateTime(timezone=True)),
        sa.Column("created_by_user_id", sa.UUID, sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_table(
        "system_announcement_reads",
        sa.Column("announcement_id", sa.UUID, sa.ForeignKey("system_announcements.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("user_id", sa.UUID, sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("read_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )


def downgrade():
    raise RuntimeError("Use verified restore or fix forward")
