"""Optional online appointments. Existing queues remain opt-in."""
import sqlalchemy as sa
from alembic import op

revision = "b2d4f6081ac3"
down_revision = "a1c3e5f709b2"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("queues", sa.Column("booking_enabled", sa.Boolean(), nullable=False, server_default=sa.false()))
    for field, default in (("slot_minutes", "15"), ("max_per_slot", "1"), ("horizon_days", "7")):
        op.add_column("queues", sa.Column("booking_" + field, sa.Integer(), nullable=False, server_default=default))
    timestamp = sa.DateTime(timezone=True)
    op.create_table(
        "bookings",
        sa.Column("id", sa.UUID(), primary_key=True),
        sa.Column("organization_id", sa.UUID(), sa.ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False),
        sa.Column("queue_id", sa.UUID(), sa.ForeignKey("queues.id", ondelete="CASCADE"), nullable=False),
        sa.Column("booking_code", sa.String(16), nullable=False),
        sa.Column("access_token", sa.String(64), nullable=False),
        sa.Column("slot_start", timestamp, nullable=False),
        sa.Column("slot_end", timestamp, nullable=False),
        sa.Column("visitor_name", sa.String(120), nullable=False),
        sa.Column("visitor_phone", sa.String(32)),
        sa.Column("note", sa.String(240)),
        sa.Column("status", sa.String(24), nullable=False),
        sa.Column("ticket_id", sa.UUID(), sa.ForeignKey("tickets.id", ondelete="SET NULL")),
        sa.Column("checked_in_at", timestamp),
        sa.Column("cancelled_at", timestamp),
        sa.Column("created_at", timestamp, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("status IN ('confirmed','checked_in','cancelled','expired')", name="booking_status"),
    )
    op.create_index("ix_bookings_queue_slot_status", "bookings", ["queue_id", "slot_start", "status"])
    op.create_index("ix_bookings_org_slot", "bookings", ["organization_id", "slot_start"])


def downgrade():
    raise RuntimeError("Use verified restore or fix forward")
