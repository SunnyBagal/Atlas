"""Remember availability separately from the selected model."""

from alembic import op

revision = "002"
down_revision = "001"


def upgrade():
    op.execute(
        "alter table core.model_profiles add column unconfigured boolean not null default false"
    )
    op.execute(
        "alter table core.providers add column discovery_status text check (discovery_status in ('ok','unconfigured','unreachable'))"
    )
    op.execute(
        "update core.model_profiles set unconfigured=true where version=1 and provider='mock'"
    )


def downgrade():
    op.execute("alter table core.providers drop column discovery_status")
    op.execute("alter table core.model_profiles drop column unconfigured")
