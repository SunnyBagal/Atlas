"""Tables for the career schema."""

from alembic import op

revision = "003"
down_revision = "002"


def upgrade():
    op.execute("create schema career")


def downgrade():
    op.execute("drop schema career cascade")
