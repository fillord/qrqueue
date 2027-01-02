"""Remember a verified device on one network for thirty days."""
import sqlalchemy as sa
from alembic import op

revision = "c3e5a7192bd4"
down_revision = "b2d4f6081ac3"


def upgrade():
    op.create_table(
        "user_trusted_devices",
        sa.Column("id", sa.UUID(), primary_key=True),
        sa.Column("user_id", sa.UUID(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("token_hash", sa.String(64), nullable=False, unique=True, index=True),
        sa.Column("trusted_ip", sa.String(64), nullable=False),
        sa.Column("user_agent", sa.String(255)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("last_used_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text("now() + interval '30 days'")),
        sa.Column("revoked_at", sa.DateTime(timezone=True)),
    )
    # Include bulk updates and administrative recovery outside the HTTP handlers.
    op.execute("""
        CREATE FUNCTION revoke_device_trust() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            UPDATE user_trusted_devices SET revoked_at = now()
            WHERE user_id = NEW.id AND revoked_at IS NULL;
            RETURN NEW;
        END $$""")
    op.execute("""
        CREATE TRIGGER user_security_changed AFTER UPDATE OF password_hash, totp_secret, is_active, deleted_at ON users
        FOR EACH ROW WHEN (OLD.password_hash IS DISTINCT FROM NEW.password_hash
            OR OLD.totp_secret IS DISTINCT FROM NEW.totp_secret
            OR NOT NEW.is_active OR NEW.deleted_at IS NOT NULL)
        EXECUTE FUNCTION revoke_device_trust()""")


def downgrade():
    raise RuntimeError("Use verified restore or fix forward")
