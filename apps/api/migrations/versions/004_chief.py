"""Tables for the chief schema."""

from alembic import op

revision = "004"
down_revision = "003"

WORKSPACE = "240e6276-4ed8-4821-910b-1c75c3b117a4"
DAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")


def table(name, fields):
    op.execute(f"""create table chief.{name} (
    id uuid primary key default gen_random_uuid(),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    workspace_id uuid not null default '{WORKSPACE}' references core.workspaces,
    {fields})""")
    op.execute(
        f"create trigger touch before update on chief.{name} for each row execute function core.touch()"
    )


VERSION = "version int not null default 1 check(version>0)"
DEMO = "is_demo boolean not null default false"
TITLE = "title text not null check(length(btrim(title)) between 1 and 300)"


def upgrade():
    op.execute("create schema chief")
    table(
        "availability",
        f"""{VERSION},
    {",".join(f"{d} int check({d} between 0 and 1440)" for d in DAYS)},
    day_start time,
    buffer_percent int not null default 15 check(buffer_percent between 0 and 50),
    unique(workspace_id)""",
    )
    # A row with null minutes says "unknown on this day", unlike a missing row.
    table(
        "availability_days",
        "day date not null,minutes int check(minutes between 0 and 1440),unique(workspace_id,day)",
    )
    table(
        "goals",
        f"""{VERSION},{TITLE},{DEMO},why text not null default '',measure text not null default '',target_on date,
    status text not null default 'active' check(status in ('active','paused','done','dropped')),
    impact int not null default 2 check(impact between 1 and 3),
    evidence jsonb not null default '[]' check(jsonb_typeof(evidence)='array')""",
    )
    table(
        "projects",
        f"""{VERSION},{TITLE},{DEMO},goal_id uuid references chief.goals on delete set null,
    status text not null default 'active' check(status in ('active','paused','done','dropped')),
    paused_reason text,revisit_on date,
    check((status='paused')=(paused_reason is not null)),
    check(revisit_on is null or status='paused')""",
    )
    table(
        "tasks",
        f"""{VERSION},{TITLE},{DEMO},finish_condition text,notes text not null default '',
    status text not null default 'inbox' check(status in ('inbox','open','blocked','done','dropped')),
    blocked_reason text,
    project_id uuid references chief.projects on delete set null,
    goal_id uuid references chief.goals on delete set null,
    estimate_minutes int check(estimate_minutes between 1 and 10080),
    due_on date,pinned boolean not null default false,private boolean not null default false,
    source_agent text references core.agents,source_kind text,source_external_id text,source_href text,source_at timestamptz,
    completed_at timestamptz,completion_evidence text,
    completion_artifact_id uuid references core.artifacts on delete set null,
    check(status<>'open' or length(btrim(finish_condition))>0 and finish_condition is not null),
    check((status='blocked')=(blocked_reason is not null)),
    check((status='done')=(completed_at is not null)),
    check((status='done')=(completion_evidence is not null)),
    check(num_nulls(source_agent,source_kind,source_external_id) in (0,3)),
    unique(workspace_id,source_agent,source_kind,source_external_id)""",
    )
    table(
        "task_dependencies",
        """task_id uuid not null references chief.tasks on delete cascade,
    depends_on_id uuid not null references chief.tasks on delete cascade,
    unique(task_id,depends_on_id),check(task_id<>depends_on_id)""",
    )
    table(
        "commitments",
        f"""{VERSION},{TITLE},{DEMO},start_at timestamptz not null,end_at timestamptz not null,
    private boolean not null default false,note text not null default '',
    project_id uuid references chief.projects on delete set null,check(end_at>start_at)""",
    )
    table(
        "day_plans",
        f"""{VERSION},day date not null,number int not null check(number>0),
    status text not null default 'proposed' check(status in ('proposed','accepted','superseded','discarded')),
    capacity_minutes int check(capacity_minutes between 0 and 1440),rough boolean not null,
    buffer_minutes int not null check(buffer_minutes>=0),
    scheduled_minutes int not null check(scheduled_minutes>=0),
    overbooked_minutes int not null check(overbooked_minutes>=0),
    detail jsonb not null check(jsonb_typeof(detail)='object'),
    basis jsonb not null check(jsonb_typeof(basis)='object'),
    check(rough=(capacity_minutes is null)),
    unique(workspace_id,day,number)""",
    )
    table(
        "plan_items",
        """plan_id uuid not null references chief.day_plans on delete cascade,
    position int not null check(position>=0),
    kind text not null check(kind in ('task','commitment','break','buffer')),
    task_id uuid references chief.tasks on delete set null,
    commitment_id uuid references chief.commitments on delete set null,
    title text not null,start_at timestamptz,minutes int not null check(minutes>0),
    locked boolean not null default false,
    check(task_id is null or kind='task'),check(commitment_id is null or kind='commitment'),
    unique(plan_id,position) deferrable initially deferred""",
    )
    table(
        "time_entries",
        """task_id uuid not null references chief.tasks on delete cascade,
    minutes int not null check(minutes between 1 and 1440),day date not null""",
    )
    table(
        "reviews",
        f"""{VERSION},week_start date not null check(extract(isodow from week_start)=1),
    status text not null default 'draft' check(status in ('draft','final')),
    facts jsonb not null check(jsonb_typeof(facts)='object'),
    achievement text,improvement text,stop_doing text,notes text not null default '',
    unique(workspace_id,week_start)""",
    )
    table(
        "decisions",
        f"""{VERSION},{TITLE},{DEMO},context text not null default '',
    options jsonb not null default '[]' check(jsonb_typeof(options)='array'),
    choice text not null check(length(btrim(choice))>0),
    criteria jsonb not null default '[]' check(jsonb_typeof(criteria)='array'),
    evidence jsonb not null default '[]' check(jsonb_typeof(evidence)='array'),
    reversibility text not null check(reversibility in ('easy','hard')),
    decided_on date not null,revisit_on date,outcome text,outcome_at timestamptz,
    check((outcome is null)=(outcome_at is null))""",
    )
    # At most one live plan of each kind per day, even if two requests race.
    for status in ("proposed", "accepted"):
        op.execute(
            f"create unique index one_{status}_plan on chief.day_plans(workspace_id,day) where status='{status}'"
        )
    for index in [
        "projects(goal_id)",
        "tasks(status,due_on)",
        "tasks(project_id)",
        "tasks(goal_id)",
        "tasks(completed_at)",
        "tasks(source_agent)",
        "tasks(completion_artifact_id)",
        "task_dependencies(depends_on_id)",
        "commitments(start_at,end_at)",
        "commitments(project_id)",
        "plan_items(task_id)",
        "plan_items(commitment_id)",
        "time_entries(task_id)",
        "time_entries(day)",
        "decisions(revisit_on)",
    ]:
        op.execute("create index on chief." + index)


def downgrade():
    op.execute("drop schema chief cascade")
