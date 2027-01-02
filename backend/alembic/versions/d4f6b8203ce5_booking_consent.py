"""Record explicit consent without assuming consent for older bookings."""
import sqlalchemy as sa
from alembic import op

revision = "d4f6b8203ce5"
down_revision = "c3e5a7192bd4"


def upgrade():
    op.add_column("bookings", sa.Column("consent_accepted_at", sa.DateTime(timezone=True), nullable=True))


def downgrade():
    raise RuntimeError("Use verified restore or fix forward")
