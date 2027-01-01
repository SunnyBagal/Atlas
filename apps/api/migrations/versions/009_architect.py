"""Revisions, traces, proposals and releases of the agents, and the revision of each run."""

from alembic import op

revision = "009"
down_revision = "008"
branch_labels = None
depends_on = None

WORKSPACE = "240e6276-4ed8-4821-910b-1c75c3b117a4"
VERSION = "version int not null default 1 check(version>0)"
AGENT = "agent text not null references core.agents"
SHA = "~ '^[0-9a-f]{64}$'"
VERDICT = "verdict text not null check(verdict in ('pass','blocked','inconclusive'))"
FAILURE = "in ('model_error','tool_error','timeout','budget','cancelled','invalid_output','other')"


def table(name, fields):
    op.execute(f"""create table architect.{name}(
    id uuid primary key default gen_random_uuid(),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    workspace_id uuid not null default '{WORKSPACE}' references core.workspaces,
    {fields})""")
    op.execute(
        f"create trigger touch before update on architect.{name} for each row execute function core.touch()"
    )


def index(name, columns):
    op.execute(
        f"create index {name}_{columns.replace(',', '_')} on architect.{name}({columns})"
    )


def text(*names):
    return ",".join(f"{n} text not null default ''" for n in names)


def frozen(name, event="update"):
    op.execute(
        f"create trigger frozen before {event} on architect.{name} for each row execute function architect.refuse()"
    )


def upgrade():
    op.execute("create schema architect")
    op.execute("""create function architect.refuse() returns trigger language plpgsql as $$
    begin raise exception 'This record does not change' using errcode='check_violation'; end $$""")
    # The same limits as ArchitectBudget. Nothing that is stored can be above them.
    table(
        "revisions",
        f"""{AGENT},number int not null check(number>0),parent_id uuid,
    status text not null default 'draft' check(status in ('draft','evaluated','awaiting_approval','active','retired')),
    prompt text not null check(btrim(prompt)<>'' and length(prompt)<=20000),
    model_profile text not null check(model_profile in ('fast','balanced','reasoning','local','judge')),
    max_calls int not null check(max_calls between 1 and 20),
    max_tokens int not null check(max_tokens between 256 and 65536),
    timeout_s int not null check(timeout_s between 10 and 600),
    tools text[] not null check(array_position(tools,null) is null),
    note text not null default '' check(length(note)<=2000),sha256 text not null check(sha256 {SHA}),
    created_by text not null check(created_by in ('seed','owner','model')),
    prompt_version int not null,activated_at timestamptz,
    check((status in ('active','retired'))=(activated_at is not null)),
    unique(agent,number),unique(agent,id),
    foreign key(agent,parent_id) references architect.revisions(agent,id) on delete set null (parent_id),
    foreign key(agent,prompt_version) references core.prompt_versions(agent,version)""",
    )
    op.execute(
        "create unique index one_active_revision on architect.revisions(agent) where status='active'"
    )
    index("revisions", "agent,parent_id")
    # Only a draft can be edited or deleted, and a state follows only from the one before.
    op.execute("""create function architect.keep_revision() returns trigger language plpgsql as $$
    begin
      if tg_op='DELETE' then
        if old.status<>'draft' then
          raise exception 'Only a draft can be deleted' using errcode='check_violation';
        end if;
        return old;
      end if;
      if (new.id,new.agent,new.number,new.created_by,new.prompt_version,new.created_at)
        is distinct from (old.id,old.agent,old.number,old.created_by,old.prompt_version,old.created_at)
        or (old.status<>'draft' or new.status<>'draft') and
        (new.prompt,new.model_profile,new.max_calls,new.max_tokens,new.timeout_s,new.tools,new.note,new.sha256)
        is distinct from
        (old.prompt,old.model_profile,old.max_calls,old.max_tokens,old.timeout_s,old.tools,old.note,old.sha256) then
        raise exception 'Only a draft can be edited' using errcode='check_violation';
      end if;
      if new.status<>old.status and (old.status,new.status) not in (
        ('draft','evaluated'),('draft','awaiting_approval'),('evaluated','awaiting_approval'),
        ('awaiting_approval','draft'),('awaiting_approval','evaluated'),('awaiting_approval','active'),
        ('active','retired'),('retired','active')) then
        raise exception 'This state does not follow' using errcode='check_violation';
      end if;
      return new;
    end $$""")
    op.execute(
        "create trigger keep before update or delete on architect.revisions for each row execute function architect.keep_revision()"
    )
    # Every setup that the code has offered, so that a deleted offer does not come back.
    table(
        "offers",
        f"{AGENT},sha256 text not null check(sha256 {SHA}),unique(agent,sha256)",
    )
    frozen("offers")
    table(
        "evaluations",
        f"""seq bigint generated always as identity,
    {AGENT},revision_id uuid not null,sha256 text not null check(sha256 {SHA}),
    baseline_id uuid,{VERDICT},
    kind text not null check(kind in ('comparison','owner_report')),
    comparison_id uuid references eval.comparisons,
    report_artifact_id uuid references core.artifacts,report_sha256 text check(report_sha256 {SHA}),
    title text not null,reasons jsonb not null default '[]' check(jsonb_typeof(reasons)='array'),
    provider text,model text,temperature double precision,
    check((kind='comparison')=(comparison_id is not null)),
    check((kind='owner_report')=(report_artifact_id is not null)),
    check((report_artifact_id is null)=(report_sha256 is null)),unique(revision_id,id),
    foreign key(agent,revision_id) references architect.revisions(agent,id) on delete cascade,
    foreign key(agent,baseline_id) references architect.revisions(agent,id)""",
    )
    frozen("evaluations")
    index("evaluations", "agent,baseline_id")
    index("evaluations", "comparison_id")
    index("evaluations", "report_artifact_id")
    # What an approval is bound to. It is checked again when the owner approves.
    table(
        "requests",
        f"""{AGENT},approval_id uuid not null unique references core.approvals on delete cascade,
    revision_id uuid not null,sha256 text not null check(sha256 {SHA}),active_id uuid,evaluation_id uuid,
    back_to text not null check(back_to in ('draft','evaluated')),
    reason text not null default '' check(length(reason)<=2000),
    check(evaluation_id is not null or btrim(reason)<>''),
    foreign key(agent,revision_id) references architect.revisions(agent,id) on delete cascade,
    foreign key(agent,active_id) references architect.revisions(agent,id),
    foreign key(revision_id,evaluation_id) references architect.evaluations(revision_id,id)""",
    )
    frozen("requests")
    index("requests", "agent,revision_id")
    index("requests", "agent,active_id")
    index("requests", "revision_id,evaluation_id")
    table(
        "releases",
        f"""seq bigint generated always as identity,{AGENT},from_id uuid,to_id uuid not null,
    kind text not null check(kind in ('promotion','rollback')),reason text not null default '',
    evaluation_id uuid,approval_id uuid unique references core.approvals,
    permission_changes jsonb not null,budget_change jsonb not null,check(from_id<>to_id),
    check((kind='promotion')=(approval_id is not null)),check(kind<>'rollback' or from_id is not null),
    foreign key(agent,from_id) references architect.revisions(agent,id),
    foreign key(agent,to_id) references architect.revisions(agent,id),
    foreign key(to_id,evaluation_id) references architect.evaluations(revision_id,id)""",
    )
    frozen("releases", "update or delete")
    index("releases", "agent,seq")
    index("releases", "agent,from_id")
    index("releases", "to_id,evaluation_id")
    # Labels come from fixed lists in code. No column here can hold text of the owner.
    table(
        "spans",
        """run_id uuid not null references core.runs on delete cascade,attempt int not null check(attempt>=0),
    label text not null check(length(label) between 1 and 80),
    kind text not null check(kind in ('queue','model','tool','local')),
    started_at timestamptz not null,ended_at timestamptz,
    state text not null check(state in ('running','done','failed','cancelled','lost')),
    check((state in ('running','lost'))=(ended_at is null)),check(ended_at>=started_at)""",
    )
    index("spans", "run_id")
    table(
        "workflows",
        f"""{VERSION},agent text references core.agents,is_demo boolean not null default false,
    title text not null check(length(btrim(title)) between 1 and 200),
    purpose text not null default '' check(length(purpose)<=2000),
    kind text not null check(kind in ('function','prompt','assistant','workflow')),
    nodes jsonb not null check(jsonb_typeof(nodes)='array' and jsonb_array_length(nodes)<=200),
    edges jsonb not null check(jsonb_typeof(edges)='array' and jsonb_array_length(edges)<=600),
    max_calls int not null check(max_calls between 0 and 1000)""",
    )
    index("workflows", "agent")
    table(
        "labels",
        f"""run_id uuid not null unique references core.runs on delete cascade,
    failure text not null check(failure {FAILURE}),note text not null default '' check(length(note)<=2000)""",
    )
    table(
        "proposals",
        f"""{VERSION},{AGENT},diagnosis text not null check(btrim(diagnosis)<>''),
    {text("change", "prediction", "competing_explanation", "evaluation_plan", "rollback")},
    regression_cases jsonb not null default '[]' check(jsonb_typeof(regression_cases)='array'),
    revision_id uuid,status text not null default 'open' check(status in ('open','tested','accepted','rejected')),
    result text,decision text check(decision in ('change','keep')),
    check(status<>'tested' or btrim(coalesce(result,''))<>''),
    check((status='accepted')=(decision is not distinct from 'change')),
    check((status='rejected')=(decision is not distinct from 'keep')),
    check(status<>'accepted' or revision_id is not null),
    foreign key(agent,revision_id) references architect.revisions(agent,id) on delete set null (revision_id)""",
    )
    index("proposals", "agent,created_at")
    index("proposals", "agent,revision_id")
    table(
        "proposal_runs",
        """proposal_id uuid not null references architect.proposals on delete cascade,
    run_id uuid not null references core.runs on delete cascade,position int not null,unique(proposal_id,run_id)""",
    )
    index("proposal_runs", "run_id")
    table(
        "suggestions",
        """proposal_id uuid not null references architect.proposals on delete cascade,
    run_id uuid not null references core.runs,items jsonb not null default '[]' check(jsonb_typeof(items)='array'),
    dropped int not null default 0 check(dropped>=0),failure text""",
    )
    index("suggestions", "proposal_id,created_at")
    index("suggestions", "run_id")
    op.execute(f"""alter table core.runs add column revision_id uuid,
    add column failure text check(failure {FAILURE}),
    add constraint runs_revision foreign key(agent,revision_id) references architect.revisions(agent,id)""")
    op.execute("create index runs_revision on core.runs(agent,revision_id)")


def downgrade():
    op.execute(
        "alter table core.runs drop constraint runs_revision,drop column revision_id,drop column failure"
    )
    op.execute("drop schema architect cascade")
