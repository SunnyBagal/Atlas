"""Tables for the career schema."""

from alembic import op

revision = "003"
down_revision = "002"

STATUSES = "('saved','preparing','applied','interview','offer','rejected','withdrawn')"
WEIGHTS = ("skills", "scope", "location", "learning", "preference")


def table(name, fields, pk="id uuid primary key default gen_random_uuid()"):
    op.execute(f"""create table career.{name} (
    {pk},
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    workspace_id uuid not null default '240e6276-4ed8-4821-910b-1c75c3b117a4' references core.workspaces,
    {fields})""")
    op.execute(
        f"create trigger touch before update on career.{name} for each row execute function core.touch()"
    )


def index(name, columns, where=""):
    label = name + "_" + columns.replace(",", "_").replace(" ", "")
    op.execute(f"create index {label} on career.{name}({columns}) {where}")


def upgrade():
    op.execute("create schema career")
    table(
        "profiles",
        """version int not null default 1 check(version>=1),headline text not null default '',
      target_roles text[] not null default '{}',seniority text,locations text[] not null default '{}',
      work_modes text[] not null default '{}' check(work_modes <@ array['remote','hybrid','onsite']),
      eligibility jsonb not null default '[]' check(jsonb_typeof(eligibility)='array'),
      compensation_note text,constraints text[] not null default '{}',
      links jsonb not null default '[]' check(jsonb_typeof(links)='array'),unique(workspace_id)""",
    )
    table(
        "criteria",
        "version int not null default 1 check(version>=1),"
        + ",".join(f"{w} int not null check({w} between 0 and 100)" for w in WEIGHTS)
        + f",check({'+'.join(WEIGHTS)}=100),unique(workspace_id)",
    )
    table(
        "skills",
        "version int not null default 1 check(version>=1),name text not null check(btrim(name)<>'')",
    )
    op.execute(
        "create unique index skills_name on career.skills(workspace_id,lower(name))"
    )
    table(
        "evidence",
        """kind text not null check(kind in ('artifact','link','owner')),title text not null check(btrim(title)<>''),
      artifact_id uuid references core.artifacts,url text check(url ~* '^https?://'),note text not null default '',
      source_agent text references core.agents,confirmed_at timestamptz,
      check((kind='artifact')=(artifact_id is not null)),check(kind<>'link' or url is not null),
      unique(id,artifact_id)""",
    )
    index("evidence", "artifact_id")
    # The artifact is repeated so that one artifact proves one skill only once.
    table(
        "evidence_skills",
        """evidence_id uuid not null references career.evidence on delete cascade,
      skill_id uuid not null references career.skills on delete cascade,artifact_id uuid,
      foreign key(evidence_id,artifact_id) references career.evidence(id,artifact_id) on delete cascade,
      unique(artifact_id,skill_id)""",
        "primary key(evidence_id,skill_id)",
    )
    index("evidence_skills", "skill_id")
    table("resumes", "name text not null check(btrim(name)<>'')")
    table(
        "resume_versions",
        """resume_id uuid not null references career.resumes on delete cascade,number int not null check(number>=1),
      sha256 text not null check(length(sha256)=64),content_md text not null check(btrim(content_md)<>''),
      reason text not null default '',unique(resume_id,number)""",
    )
    table(
        "claims",
        """version_id uuid not null references career.resume_versions on delete cascade,position int not null check(position>=1),
      text text not null,status text not null default 'unconfirmed' check(status in ('confirmed','unconfirmed')),
      unique(version_id,position)""",
    )
    table(
        "claim_evidence",
        """claim_id uuid not null references career.claims on delete cascade,
      evidence_id uuid not null references career.evidence on delete cascade""",
        "primary key(claim_id,evidence_id)",
    )
    index("claim_evidence", "evidence_id")
    table(
        "jobs",
        """version int not null default 1 check(version>=1),title text not null check(btrim(title)<>''),
      employer text not null check(btrim(employer)<>''),location text,
      work_mode text check(work_mode in ('remote','hybrid','onsite')),seniority text,
      source_url text check(source_url ~* '^https?://'),canonical_url text,source_name text not null default 'manual',
      external_id text,posted_on date,closes_on date,checked_at timestamptz,check_note text,
      availability text not null default 'unknown' check(availability in ('unknown','open','closed')),
      compensation text,description text not null default '',eligibility_note text,is_demo boolean not null default false,
      check(availability='unknown' or checked_at is not null),check((source_url is null)=(canonical_url is null))""",
    )
    op.execute(
        "create unique index jobs_external on career.jobs(workspace_id,lower(source_name),external_id) where external_id is not null"
    )
    op.execute(
        "create unique index jobs_url on career.jobs(workspace_id,canonical_url) where canonical_url is not null"
    )
    index("jobs", "created_at")
    table(
        "requirements",
        """job_id uuid not null references career.jobs on delete cascade,position int not null check(position>=1),
      text text not null check(btrim(text)<>''),kind text not null check(kind in ('required','preferred')),
      skill_id uuid references career.skills on delete set null,years int check(years between 0 and 60),
      unique(job_id,position)""",
    )
    index("requirements", "skill_id")
    table(
        "matches",
        """job_id uuid not null references career.jobs on delete cascade,stale boolean not null default false,
      hard jsonb not null,components jsonb not null,requirements jsonb not null,
      fit int check(fit between 0 and 100),confidence int not null check(confidence between 0 and 100),
      recommendation text not null check(recommendation in ('apply','investigate','stretch','skip')),
      reasons jsonb not null,closing_step text,check(recommendation<>'stretch' or closing_step is not null)""",
    )
    index("matches", "job_id,created_at")
    table(
        "applications",
        f"""version int not null default 1 check(version>=1),job_id uuid not null unique references career.jobs,
      status text not null default 'saved' check(status in {STATUSES}),
      applied_on date,follow_up_on date,notes text not null default '',
      check(status<>'applied' or applied_on is not null)""",
    )
    index("applications", "follow_up_on", "where follow_up_on is not null")
    index("applications", "status")
    # Append only. An undo is a new event that names the one it reverses.
    table(
        "application_events",
        f"""application_id uuid not null references career.applications on delete cascade,seq int not null check(seq>=1),
      from_status text check(from_status in {STATUSES}),to_status text not null check(to_status in {STATUSES}),
      happened_on date not null,note text not null default '',
      reverses uuid unique references career.application_events on delete cascade,unique(application_id,seq)""",
    )
    table(
        "drafts",
        """version int not null default 1 check(version>=1),
      application_id uuid not null references career.applications on delete cascade,
      kind text not null check(kind in ('resume','cover','outreach')),
      status text not null default 'generating' check(status in ('generating','review','final')),
      base_version_id uuid not null references career.resume_versions,instructions text not null default '',
      content_md text not null default '',provider text not null,model text not null,is_mock boolean not null,
      run_id uuid unique references core.runs,artifact_id uuid references core.artifacts,
      check((status='final')=(artifact_id is not null))""",
    )
    index("drafts", "application_id")
    index("drafts", "base_version_id")
    index("drafts", "artifact_id")
    table(
        "draft_changes",
        """draft_id uuid not null references career.drafts on delete cascade,position int not null check(position>=1),
      before text not null,after text not null,check(before<>after),
      claim_status text not null check(claim_status in ('supported','unsupported')),reason text not null,
      evidence_ids uuid[] not null default '{}',decision text check(decision in ('accept','reject')),
      claim_confirmed boolean not null default false,
      check(decision is distinct from 'accept' or claim_status='supported' or claim_confirmed),
      unique(draft_id,position)""",
    )
    table(
        "interviews",
        """job_id uuid references career.jobs on delete set null,skill_id uuid references career.skills on delete set null,
      rubric_version int not null check(rubric_version>=1)""",
    )
    index("interviews", "job_id")
    index("interviews", "skill_id")
    table(
        "interview_questions",
        """interview_id uuid not null references career.interviews on delete cascade,position int not null check(position>=1),
      prompt text not null,kind text not null check(kind in ('concept','design','behavioral')),
      criteria text[] not null check(cardinality(criteria)>=1),explanation text not null,exercise_hint text not null,
      answer text,run_id uuid references core.runs,feedback jsonb,
      check(feedback is null or answer is not null),unique(interview_id,position)""",
    )
    index("interview_questions", "run_id")

    # A match is a snapshot. Any change to what it was computed from marks it stale.
    op.execute("""create function career.stale_all() returns trigger language plpgsql as $$
        begin update career.matches set stale=true where not stale; return null; end $$""")
    op.execute("""create function career.stale_job() returns trigger language plpgsql as $$
        begin update career.matches set stale=true where not stale and job_id=(case when tg_op='DELETE' then old.job_id else new.job_id end);
        return null; end $$""")
    op.execute("""create function career.stale_own() returns trigger language plpgsql as $$
        begin update career.matches set stale=true where not stale and job_id=new.id; return null; end $$""")
    for name in (
        "profiles",
        "criteria",
        "skills",
        "evidence",
        "evidence_skills",
        "resume_versions",
    ):
        op.execute(
            f"create trigger stale after insert or update or delete on career.{name} for each statement execute function career.stale_all()"
        )
    op.execute(
        "create trigger stale after insert or update or delete on career.requirements for each row execute function career.stale_job()"
    )
    op.execute(
        "create trigger stale after update on career.jobs for each row execute function career.stale_own()"
    )


def downgrade():
    op.execute("drop schema career cascade")
