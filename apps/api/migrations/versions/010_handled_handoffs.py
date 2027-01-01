"""Remember which incoming work the owner handled in FOUNDRY."""

from alembic import op

revision = "010"
down_revision = "009"


def upgrade():
    op.execute("""create table build.handled_handoffs (
        handoff_id uuid primary key references core.handoffs on delete cascade,
        handled_at timestamptz not null default now(),
        product_id uuid references build.products on delete set null,
        work_item_id uuid references build.work_items on delete set null,
        check (num_nonnulls(product_id, work_item_id) <= 1)
    )""")
    for field in ("product_id", "work_item_id"):
        op.execute(
            f"create index on build.handled_handoffs({field}) where {field} is not null"
        )


def downgrade():
    op.execute("drop table build.handled_handoffs")
