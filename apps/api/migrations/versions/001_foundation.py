"""Initial, single-workspace relational schema."""

from alembic import op

revision = "001"
down_revision = None


def table(name, fields, pk="id uuid primary key default gen_random_uuid()"):
    op.execute(f"""create table {name} (
    {pk},
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    workspace_id uuid not null default '240e6276-4ed8-4821-910b-1c75c3b117a4' references core.workspaces,
    {fields})""")
    op.execute(
        f"create trigger touch before update on {name} for each row execute function core.touch()"
    )


def upgrade():
    for schema in ("core", "learn", "eval"):
        op.execute("create schema " + schema)
    op.execute("create extension if not exists vector")
    op.execute("""create function core.touch() returns trigger language plpgsql as $$
        begin new.updated_at=now(); return new; end $$""")
    op.execute(
        "create table core.workspaces (id uuid primary key,name text,created_at timestamptz default now(),updated_at timestamptz default now())"
    )
    table("core.profiles", "name text,unique(workspace_id)")
    table(
        "core.preferences",
        "version int default 1,settings jsonb not null,unique(workspace_id)",
    )
    table("core.logins", "digest text unique,csrf text,expires_at timestamptz")
    table("core.agents", "manifest jsonb not null", "slug text primary key")
    table(
        "core.prompt_versions",
        "agent text references core.agents,version int,hash text,body text,unique(agent,version)",
    )
    table("core.providers", "enabled boolean", "id text primary key")
    table(
        "core.model_profiles",
        "provider text references core.providers,model text,temperature float,max_tokens int,version int default 1",
        "profile text primary key",
    )
    table("core.sessions", "agent text references core.agents,title text")
    table(
        "core.runs",
        """agent text references core.agents,kind text,title text,status text default 'queued',
      started_at timestamptz,finished_at timestamptz, duration_ms int,provider text,model text,is_mock boolean default false,
      prompt_version int,usage jsonb default '{"calls": 0,"input_tokens": 0,"output_tokens": 0,"cost_usd": null}',
      error jsonb,parent_run_id uuid references core.runs,result jsonb,cancel_requested boolean default false,
      foreign key(agent,prompt_version) references core.prompt_versions(agent,version)""",
    )
    table(
        "core.jobs",
        "run_id uuid unique references core.runs on delete cascade,payload jsonb,attempts int default 0,available_at timestamptz default now(),lease_id uuid,lease_until timestamptz,timeout_s int,done boolean default false",
    )
    table("core.workers", "heartbeat timestamptz")
    table(
        "core.run_events",
        "run_id uuid references core.runs on delete cascade,seq int,kind text,data jsonb,unique(run_id,seq)",
    )
    table(
        "core.messages",
        "session_id uuid references core.sessions,role text,content text,run_id uuid references core.runs,unique(run_id,role)",
    )
    table("core.idempotency", "key text unique,hash text,response jsonb")
    table(
        "core.artifacts",
        "agent text references core.agents,kind text,title text,mime text,size bigint,sha256 text,is_demo boolean default false,run_id uuid references core.runs",
    )
    table(
        "core.approvals",
        "agent text references core.agents,action text,title text,risk text,preview jsonb,affected text[],payload_hash text,status text default 'pending',expires_at timestamptz,run_id uuid references core.runs,note text",
    )
    table(
        "core.handoffs",
        "sender text references core.agents,recipient text references core.agents,intent text,note text,expected_output text,status text default 'needs_approval',approval_id uuid unique references core.approvals,parent_run_id uuid references core.runs,hop_count int check(hop_count=1)",
    )
    table(
        "core.handoff_artifacts",
        "handoff_id uuid references core.handoffs,artifact_id uuid references core.artifacts,unique(handoff_id,artifact_id)",
    )
    table(
        "core.memories",
        "version int default 1,kind text,subject text,claim text,source text,status text,sensitivity text,allowed_agents text[],valid_from timestamptz,valid_to timestamptz,last_reviewed_at timestamptz,project_id uuid,conflicts_with_id uuid references core.memories on delete set null",
    )
    table(
        "core.sources",
        "memory_id uuid references core.memories on delete cascade,version int,sha256 text",
    )
    table(
        "core.document_chunks",
        "source_id uuid references core.sources on delete cascade,model text,embedding vector,bounds int[]",
    )
    table(
        "core.activity",
        "actor text,action text,entity_kind text,entity_id uuid,summary text",
    )
    op.execute("""create view core.usage_daily as select (created_at at time zone 'UTC')::date as date,
      sum((usage->>'calls')::int) as calls,sum((usage->>'input_tokens')::int) as input_tokens,
      sum((usage->>'output_tokens')::int) as output_tokens,
      case when count(*)=count(usage->>'cost_usd') then sum((usage->>'cost_usd')::float) end as cost_usd
      from core.runs group by 1""")
    table(
        "eval.contracts",
        "lineage_id uuid,revision int,version int default 1,status text default 'draft',spec jsonb,locked_at timestamptz,unique(lineage_id,revision)",
    )
    table("eval.datasets", "name text,origin text,is_demo boolean,notes text")
    table(
        "eval.dataset_versions",
        "dataset_id uuid references eval.datasets on delete cascade,number int,sha256 text,row_count int,splits jsonb,duplicate_inputs int,split_leaks int,reason text,holdout_exposed_at timestamptz,unique(dataset_id,number)",
    )
    table(
        "eval.cases",
        "version_id uuid references eval.dataset_versions on delete cascade,case_id text,position int,split text,body jsonb,unique(version_id,case_id)",
    )
    table(
        "eval.runs",
        "run_id uuid unique references core.runs,contract_id uuid references eval.contracts,version_id uuid references eval.dataset_versions,manifest jsonb,total int,completed int default 0",
    )
    table(
        "eval.comparisons", "eval_run_id uuid unique references eval.runs,report jsonb"
    )
    table(
        "eval.grades",
        "comparison_id uuid references eval.comparisons,case_pk uuid references eval.cases,transition text,failure_category text,unique(comparison_id,case_pk)",
    )
    table(
        "eval.overrides",
        "grade_id uuid references eval.grades,variant text,passed bool,reason text",
    )
    table(
        "eval.reviews",
        "grade_id uuid unique references eval.grades,swapped bool,verdict text,note text",
    )
    table("learn.curricula", "hash text unique,content jsonb,active bool")
    table(
        "learn.skills",
        "slug text unique,state text default 'not_assessed',confidence int,independent_at timestamptz,retained_at timestamptz",
    )
    table("learn.diagnostics", "answers jsonb")
    table("learn.roadmaps", "version int default 1,items jsonb,unique(workspace_id)")
    table(
        "learn.progress",
        "lesson_id uuid,section_id uuid,answer text,unique(lesson_id,section_id)",
    )
    table(
        "learn.exercise_versions",
        "exercise_id uuid,skill_id uuid references learn.skills,version int,hash text,content jsonb,unique(exercise_id,version)",
    )
    table(
        "learn.cycles",
        "exercise_id uuid,hints int[] default '{}',solution_at timestamptz",
    )
    table(
        "learn.attempts",
        "run_id uuid unique references core.runs,version_id uuid references learn.exercise_versions,cycle_id uuid references learn.cycles,exercise_id uuid,mode text,status text default 'queued',code text,code_hash text,assisted boolean,hints_used int,solution_viewed boolean,output jsonb default '{}',explanation jsonb",
    )
    table(
        "learn.review_items",
        "skill_id uuid references learn.skills,due_at timestamptz,interval_days int,answer text",
    )
    table(
        "learn.review_history",
        "review_id uuid references learn.review_items,rating int",
    )
    harden()


def harden():
    required = {
        "core.workspaces": "name created_at updated_at",
        "core.profiles": "name",
        "core.preferences": "version",
        "core.logins": "digest csrf expires_at",
        "core.prompt_versions": "agent version hash body",
        "core.providers": "enabled",
        "core.model_profiles": "provider model version",
        "core.sessions": "agent",
        "core.runs": "agent kind title status is_mock prompt_version usage cancel_requested",
        "core.jobs": "run_id payload attempts available_at timeout_s done",
        "core.workers": "heartbeat",
        "core.run_events": "run_id seq kind data",
        "core.messages": "session_id role content run_id",
        "core.idempotency": "key hash",
        "core.artifacts": "agent kind title mime size sha256 is_demo",
        "core.approvals": "agent action title risk preview affected payload_hash status expires_at",
        "core.handoffs": "sender recipient intent note expected_output status approval_id hop_count",
        "core.handoff_artifacts": "handoff_id artifact_id",
        "core.memories": "version kind subject claim source status sensitivity allowed_agents",
        "core.sources": "memory_id version sha256",
        "core.document_chunks": "source_id model embedding bounds",
        "core.activity": "actor action entity_kind entity_id summary",
        "eval.contracts": "lineage_id revision version status spec",
        "eval.datasets": "name origin is_demo notes",
        "eval.dataset_versions": "dataset_id number sha256 row_count splits duplicate_inputs split_leaks",
        "eval.cases": "version_id case_id position body",
        "eval.runs": "run_id contract_id version_id manifest total completed",
        "eval.comparisons": "eval_run_id report",
        "eval.grades": "comparison_id case_pk transition",
        "eval.overrides": "grade_id variant passed reason",
        "eval.reviews": "grade_id swapped",
        "learn.curricula": "hash content active",
        "learn.skills": "slug state",
        "learn.diagnostics": "answers",
        "learn.roadmaps": "version items",
        "learn.progress": "lesson_id section_id",
        "learn.exercise_versions": "exercise_id skill_id version hash content",
        "learn.cycles": "exercise_id hints",
        "learn.attempts": "run_id version_id cycle_id exercise_id mode status code code_hash assisted hints_used solution_viewed output",
        "learn.review_items": "skill_id due_at interval_days",
        "learn.review_history": "review_id rating",
    }
    checks = {
        "core.agents": "slug in ('helm','forge','prism','vector','signal','foundry','radar','lens','loom')",
        "core.providers": "id in ('mock','ollama','openai_compatible','anthropic')",
        "core.model_profiles": "profile in ('fast','balanced','reasoning','local','embedding','judge') and max_tokens>0 and temperature between 0 and 2",
        "core.runs": "status in ('queued','running','awaiting_approval','succeeded','failed','cancelled') and duration_ms>=0 and (usage->>'calls')::int>=0 and (usage->>'input_tokens')::int>=0 and (usage->>'output_tokens')::int>=0",
        "core.jobs": "attempts>=0 and timeout_s>0",
        "core.run_events": "seq>0 and kind in ('status','step','tool','delta','result','error')",
        "core.messages": "role in ('user','assistant')",
        "core.artifacts": "size>=0",
        "core.approvals": "status in ('pending','approved','rejected','expired') and risk in ('low','medium','high')",
        "core.handoffs": "status in ('needs_approval','queued','accepted','completed','rejected') and sender<>recipient",
        "core.memories": "kind in ('episodic','semantic','procedural','preference','project') and status in ('confirmed','inferred','disputed') and sensitivity in ('normal','private')",
        "eval.contracts": "revision>0 and status in ('draft','locked') and (status='locked')=(locked_at is not null)",
        "eval.datasets": "origin in ('synthetic','observed')",
        "eval.dataset_versions": "number>0 and row_count>0 and duplicate_inputs>=0 and split_leaks>=0",
        "eval.cases": "position>=0 and split in ('dev','calibration','holdout')",
        "eval.runs": "total>=0 and completed between 0 and total",
        "eval.grades": "transition in ('improved','regressed','both_pass','both_fail','unmatched','awaiting_reference')",
        "eval.overrides": "variant in ('a','b')",
        "eval.reviews": "verdict in ('left','right','tie','uncertain')",
        "learn.skills": "state in ('not_assessed','assisted','independent','retained') and confidence between 0 and 4",
        "learn.attempts": "mode in ('run','submit') and status in ('queued','running','passed','failed','error','timeout','cancelled','unverified') and hints_used>=0",
        "learn.review_items": "interval_days>0",
        "learn.review_history": "rating between 1 and 4",
    }
    for name, fields in required.items():
        clauses = [f"alter column {k} set not null" for k in fields.split()]
        if "version" in fields.split():
            clauses.append("add check (version>0)")
        op.execute(f"alter table {name} " + ", ".join(clauses))
    for name, condition in checks.items():
        op.execute(f"alter table {name} add check ({condition})")
    op.execute(
        "alter table core.runs add foreign key(provider) references core.providers"
    )
    op.execute(
        "create unique index one_active_curriculum on learn.curricula(active) where active"
    )
    for index in [
        "core.runs(agent,created_at)",
        "core.runs(parent_run_id)",
        "core.sessions(agent,created_at)",
        "core.approvals(run_id)",
        "core.artifacts(run_id)",
        "core.handoffs(sender)",
        "core.handoffs(recipient)",
        "core.handoffs(parent_run_id)",
        "core.memories(conflicts_with_id)",
        "eval.runs(contract_id)",
        "eval.runs(version_id)",
        "eval.grades(case_pk)",
        "learn.exercise_versions(skill_id)",
        "learn.attempts(version_id)",
        "learn.attempts(cycle_id)",
        "learn.review_items(skill_id)",
        "core.runs(status,created_at)",
        "core.jobs(done,available_at,lease_until)",
        "core.messages(session_id,created_at)",
        "core.artifacts(agent,created_at)",
        "core.approvals(status,expires_at)",
        "core.handoff_artifacts(artifact_id)",
        "core.sources(memory_id)",
        "core.document_chunks(source_id)",
        "eval.cases(version_id,position)",
        "eval.overrides(grade_id)",
        "learn.cycles(exercise_id,created_at)",
        "learn.attempts(exercise_id,created_at)",
        "learn.review_items(due_at)",
        "learn.review_history(review_id)",
    ]:
        op.execute("create index on " + index)


def downgrade():
    for schema in ("learn", "eval", "core"):
        op.execute("drop schema " + schema + " cascade")
