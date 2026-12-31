"""Move tickets without changing their identity."""
import sqlalchemy as sa
from alembic import op

revision = "a1c3e5f709b2"
down_revision = "f0b2c4d6e8a1"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("tickets", sa.Column("priority", sa.Integer(), nullable=False, server_default="0"))
    op.add_column("tickets", sa.Column("transferred_from_queue_id", sa.UUID(),
                  sa.ForeignKey("queues.id", ondelete="SET NULL"), nullable=True))
    op.add_column("tickets", sa.Column("transferred_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("tickets", sa.Column("transfer_count", sa.Integer(), nullable=False, server_default="0"))


def downgrade():
    raise RuntimeError("Use verified restore or fix forward")
