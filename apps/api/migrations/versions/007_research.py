"""Research library, immutable passage anchors and experiment registry."""

from alembic import op

revision = "007"
down_revision = "006"
V = "version integer not null default 1 check(version>0)"
TITLE = "title text not null check(btrim(title)<>'')"
PAPER = "paper_id uuid not null references research.papers on delete cascade"
REVIEW = "review_id uuid not null references research.reviews on delete cascade"
RUN = "run_id uuid unique references core.runs"
HASH = "sha256 text check(sha256 ~ '^[0-9a-f]{64}$')"
SPAN = """passage_id uuid not null references research.passages,
start_pos integer not null check(start_pos>=0),end_pos integer not null check(end_pos>start_pos)"""


def table(name, fields):
    op.execute(f"""create table research.{name}(
     id uuid primary key default gen_random_uuid(),workspace_id uuid not null default '240e6276-4ed8-4821-910b-1c75c3b117a4' references core.workspaces,
     created_at timestamptz not null default now(),updated_at timestamptz not null default now(),{fields})""")
    op.execute(
        f"create trigger touch before update on research.{name} for each row execute function core.touch()"
    )


def upgrade():
    op.execute("create schema research")
    table(
        "papers",
        f"""{V},{TITLE},authors text[] not null,year int check(year between 1 and 9999),
    kind text not null check(kind in ('preprint','article','report','other')),doi text unique,arxiv_id text,arxiv_base text unique,url text,venue text,abstract text,
    published_on date,updated_on date,retrieved_at timestamptz,source text not null default 'manual' check(source in ('manual','arxiv','pdf','openalex','crossref')),
    identifiers text not null default 'unverified' check(identifiers in ('verified','unverified')),
    publication_status text not null check(publication_status in ('current','withdrawn','superseded','unknown')),
    read text not null check(read in ('unread','reading','read')),topics text[] not null,triage jsonb,is_demo bool not null default false,
    merged_into uuid references research.papers,check(merged_into<>id),check((arxiv_base is null)=(arxiv_id is null)),
    check(identifiers='unverified' or (source='arxiv' and (doi is not null or arxiv_id is not null)))""",
    )
    table(
        "versions",
        f"""{PAPER},label text not null,published_on date,retrieved_at timestamptz not null default now(),
    {HASH},pages int check(pages between 1 and 1000),empty_pages int[] not null default '{{}}',{RUN},failure text,
    check((run_id is null)=(sha256 is null)),unique(paper_id,sha256)""",
    )
    table(
        "passages",
        f"""version_id uuid not null references research.versions on delete cascade,page int check(page>0),section text,
    position int not null check(position>0),text text not null check(btrim(text)<>''),{HASH} not null,is_abstract bool not null default false,unique(version_id,position)""",
    )
    table(
        "annotations",
        f"""{V},{SPAN},note text not null,colour text not null check(colour in ('yellow','green','blue','red'))""".replace(
            "references research.passages,",
            "references research.passages on delete cascade,",
        ),
    )
    table(
        "topics",
        f"{V},watch text[] not null,exclude text[] not null,unique(workspace_id)",
    )
    table("collections", f"{V},name text not null check(btrim(name)<>'')")
    table(
        "collection_items",
        f"collection_id uuid not null references research.collections on delete cascade,{PAPER},unique(collection_id,paper_id)",
    )
    table("notes", f"{V},{TITLE},text text not null")
    table(
        "note_papers",
        f"note_id uuid not null references research.notes on delete cascade,{PAPER},unique(note_id,paper_id)",
    )
    table(
        "sources",
        "source text not null unique check(source='arxiv'),enabled bool not null default false,last_success_at timestamptz,last_error text",
    )
    table(
        "searches",
        f"""source text not null references research.sources(source),query text not null,maximum int not null check(maximum between 1 and 25),
    {RUN} not null,searched_at timestamptz,total int check(total>=0),candidates jsonb not null default '[]' check(jsonb_typeof(candidates)='array'),failure text""",
    )
    table(
        "reviews",
        f"""{V},version_id uuid not null references research.versions on delete cascade,
    status text not null default 'draft' check(status in ('draft','final')),basis text not null check(basis in ('abstract','metadata','full_text')),
    question text not null default '',background text not null default '',method text not null default '',data text not null default '',
    baselines text not null default '',metrics text not null default '',assumptions text not null default '',limitations text not null default '',
    critique text not null default '',replication text not null default ''""",
    )
    table(
        "claims",
        f"""{REVIEW},text text not null check(btrim(text)<>''),by_author text not null check(by_author in ('owner','authors')),
    kind text not null check(kind in ('claim','result','limitation','hypothesis')),stance text not null check(stance in ('supported','contradicted','unclear'))""",
    )
    table(
        "results",
        f"""{REVIEW},position int not null check(position>=0),metric text not null check(btrim(metric)<>''),value double precision,unit text,dataset text,split text,n int check(n>0),baseline text,unique(review_id,position)""",
    )
    table(
        "evidence",
        f"""{SPAN},relation text not null check(relation in ('supports','contradicts')),
    claim_id uuid references research.claims on delete cascade,result_id uuid unique references research.results on delete cascade,check(num_nonnulls(claim_id,result_id)=1)""",
    )
    table(
        "suggestions",
        f"""{REVIEW},{RUN} not null,part text not null check(part in ('review','claims')),basis jsonb not null,
    items jsonb not null default '[]' check(jsonb_typeof(items)='array'),dropped int not null default 0 check(dropped>=0),failure text""",
    )
    table(
        "experiments",
        f"""{V},{TITLE},hypothesis text not null,falsified_by text not null,baselines text not null,controls text not null,seeds int[] not null,
    data_source text not null,metric text not null,analysis_plan text not null,success_rule text not null,failure_rule text not null,
    estimate_minutes int check(estimate_minutes>=0),status text not null default 'design' check(status in ('design','locked','finished','abandoned')),
    plan_sha256 text check(plan_sha256 ~ '^[0-9a-f]{{64}}$'),finding text,
    check(status not in ('locked','finished') or plan_sha256 is not null),check(status not in ('finished','abandoned') or finding is not null)""",
    )
    exp = (
        "experiment_id uuid not null references research.experiments on delete cascade"
    )
    table(
        "experiment_papers",
        f"{exp},paper_id uuid not null references research.papers,unique(experiment_id,paper_id)",
    )
    table("deviations", f"{exp},text text not null check(btrim(text)<>'')")
    table(
        "runs",
        f"""{exp},{RUN},origin text not null check(origin in ('recorded','sandbox')),started_at timestamptz,finished_at timestamptz,
    environment text not null,code text,code_sha256 text check(code_sha256 ~ '^[0-9a-f]{{64}}$'),stdout text check(octet_length(stdout)<=65536),problem text,
    seed int,observations jsonb not null default '[]' check(jsonb_typeof(observations)='array'),artifact_ids uuid[] not null default '{{}}',
    outcome text check(outcome in ('success','failure','inconclusive','not_run')),note text not null default '',
    check(finished_at>=started_at),check((origin='sandbox')=(run_id is not null)),check((origin='sandbox')=(code is not null and code_sha256 is not null))""",
    )
    table(
        "shares",
        "review_id uuid not null references research.reviews,handoff_id uuid not null unique references core.handoffs",
    )
    freeze()
    for idx in (
        "papers(merged_into)",
        "annotations(passage_id)",
        "collection_items(paper_id)",
        "note_papers(paper_id)",
        "searches(created_at)",
        "reviews(version_id)",
        "claims(review_id)",
        "evidence(passage_id)",
        "evidence(claim_id)",
        "suggestions(review_id)",
        "experiment_papers(paper_id)",
        "deviations(experiment_id)",
        "runs(experiment_id)",
        "shares(review_id)",
    ):
        op.execute(f"create index on research.{idx}")


def freeze():
    op.execute("""create function research.refuse() returns trigger language plpgsql as $$
        begin raise exception 'Frozen record' using errcode='check_violation'; end $$""")

    def frozen(table, event, when=""):
        op.execute(
            f"create trigger frozen_{event.split()[0]} before {event} on research.{table} for each row {when} execute function research.refuse()"
        )

    frozen("passages", "update")
    frozen("deviations", "update or delete")
    frozen(
        "experiments",
        "update of title,hypothesis,falsified_by,baselines,controls,seeds,data_source,metric,analysis_plan,success_rule,failure_rule,estimate_minutes,plan_sha256",
        "when (old.plan_sha256 is not null)",
    )
    frozen("experiments", "delete", "when (old.plan_sha256 is not null)")
    frozen("runs", "update of code,code_sha256,origin,run_id,experiment_id,seed")
    frozen("runs", "delete")
    op.execute("""create trigger freeze_output before update of stdout,finished_at,observations,problem,environment on research.runs
        for each row when (old.finished_at is not null or old.origin='recorded') execute function research.refuse()""")
    frozen("reviews", "delete", "when (old.status='final')")
    frozen(
        "reviews",
        "update",
        """when (old.status='final' and (new.status<>'draft' or
      (to_jsonb(new)-array['status','version','updated_at']) is distinct from (to_jsonb(old)-array['status','version','updated_at'])))""",
    )
    # Check both sides of a reassignment, and lock the owning row against a concurrent finalization.
    op.execute("""create function research.guard_child() returns trigger language plpgsql as $$
    declare item record; rid uuid; locked boolean;
    begin
      for item in select * from (values(to_jsonb(old)),(to_jsonb(new))) as sides(data) where data is not null loop
        if tg_table_name='experiment_papers' then
          select plan_sha256 is not null into locked from research.experiments where id=cast(item.data->>'experiment_id' as uuid) for update;
        else
          if tg_table_name='evidence' then
            select review_id into rid from research.claims where id=cast(item.data->>'claim_id' as uuid)
              union all select review_id from research.results where id=cast(item.data->>'result_id' as uuid);
          else rid=cast(item.data->>'review_id' as uuid); end if;
          select status='final' into locked from research.reviews where id=rid for update;
        end if;
        if locked then raise exception 'Frozen parent' using errcode='check_violation'; end if;
      end loop;
      if tg_op='DELETE' then return old; end if;
      return new;
    end $$""")
    for name in ("claims", "results", "evidence", "experiment_papers"):
        op.execute(
            f"create trigger frozen_parent before insert or update or delete on research.{name} for each row execute function research.guard_child()"
        )


def downgrade():
    op.execute("drop schema if exists research cascade")
