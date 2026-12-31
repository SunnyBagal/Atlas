"""Tables for the chief schema."""

from alembic import op

revision = "004"
down_revision = "003"


def upgrade():
    op.execute("create schema chief")


def downgrade():
    op.execute("drop schema chief cascade")
