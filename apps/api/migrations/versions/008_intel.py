"""Tables for the intel schema."""

from alembic import op

revision = "008"
down_revision = "007"
branch_labels = None
depends_on = None

WORKSPACE = "240e6276-4ed8-4821-910b-1c75c3b117a4"
VERSION = "version int not null default 1 check(version>0)"
DECISION = "decision_id uuid not null references intel.decisions on delete cascade"
URL = "url text check(url ~* '^https?://' and length(url)<=2000)"
SHA = "~ '^[0-9a-f]{64}$'"
RECOMMENDATION = "('build','reuse','investigate','defer','stop')"
STATE = "('observed','vendor_claimed','contradicted','unavailable','unknown')"


def table(name, fields):
    op.execute(f"""create table intel.{name}(
    id uuid primary key default gen_random_uuid(),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    workspace_id uuid not null default '{WORKSPACE}' references core.workspaces,
    {fields})""")
    op.execute(
        f"create trigger touch before update on intel.{name} for each row execute function core.touch()"
    )


def index(name, columns):
    op.execute(
        f"create index {name}_{columns.replace(',', '_')} on intel.{name}({columns})"
    )


def text(*names):
    return ",".join(f"{n} text not null default ''" for n in names)


def frozen(name, columns="", when=""):
    """Rows, or some of their columns, that an update may never change."""
    of = f"of {columns}" if columns else ""
    op.execute(
        f"create trigger frozen before update {of} on intel.{name} for each row {when} execute function intel.refuse()"
    )


def upgrade():
    op.execute("create schema intel")
    op.execute("""create function intel.refuse() returns trigger language plpgsql as $$
    begin raise exception 'This record does not change' using errcode='check_violation'; end $$""")
    table(
        "decisions",
        f"""{VERSION},is_demo boolean not null default false,
    question text not null check(length(btrim(question)) between 1 and 300),
    {text("audience", "situation", "workaround", "friction", "outcome", "distribution")},
    personal int not null check(personal between 0 and 100),learning int not null check(learning between 0 and 100),
    market int not null check(market between 0 and 100),check(personal+learning+market=100),
    hours_ceiling numeric check(hours_ceiling>=0),decide_by date,
    hypothesis text not null default '',hypothesis_locked_at timestamptz,
    check(hypothesis_locked_at is null or btrim(hypothesis)<>''),
    status text not null default 'open' check(status in ('open','decided','reopened')),
    recommendation text check(recommendation in {RECOMMENDATION}),reason text,wrong_if text,revisit_when text,
    estimate jsonb check(jsonb_typeof(estimate)='object'),
    check(status<>'decided' or (recommendation is not null and btrim(reason)<>'' and btrim(wrong_if)<>''
      and reason is not null and wrong_if is not null))""",
    )
    frozen(
        "decisions",
        "hypothesis,hypothesis_locked_at",
        """when (old.hypothesis_locked_at is not null and
        (new.hypothesis,new.hypothesis_locked_at) is distinct from (old.hypothesis,old.hypothesis_locked_at))""",
    )
    table(
        "decision_history",
        f"""{DECISION},seq bigint generated always as identity,
    action text not null check(btrim(action)<>''),data jsonb not null check(jsonb_typeof(data)='object')""",
    )
    index("decision_history", "decision_id,seq")
    frozen("decision_history")
    table(
        "alternatives",
        f"""{DECISION},{VERSION},name text not null check(length(btrim(name)) between 1 and 300),
    kind text not null check(kind in ('direct','substitute','built_in','manual','nothing')),{URL},unique(decision_id,id)""",
    )
    op.execute(
        "create unique index alternatives_nothing on intel.alternatives(decision_id) where kind='nothing'"
    )
    # The name and every alias, so that one product cannot appear twice.
    table(
        "alternative_names",
        """decision_id uuid not null,alternative_id uuid not null,position int not null check(position>=0),
    name text not null check(btrim(name)<>''),key text not null check(key<>''),unique(decision_id,key),unique(alternative_id,position),
    foreign key(decision_id,alternative_id) references intel.alternatives(decision_id,id) on delete cascade""",
    )
    table(
        "plan_snapshots",
        f"""alternative_id uuid not null references intel.alternatives on delete restrict,
    plan text check(btrim(plan)<>''),region text check(btrim(region)<>''),user_type text check(btrim(user_type)<>''),
    observed_on date not null,page_version text,{URL},
    amount numeric check(amount>=0),currency text check(currency ~ '^[A-Z]{{3}}$'),
    period text check(period in ('month','year','once','free')),per text check(per in ('user','team','device')),
    check((amount is null)=(period is null) and (amount is null)=(currency is null)),
    check(amount is not null or per is null),check((period='free')=(amount=0)),
    text text not null,outcome text not null check(outcome in ('ok','failed')),failure text,
    check((outcome='ok' and failure is null and btrim(text)<>'') or
      (outcome='failed' and failure is not null and btrim(failure)<>'' and text='' and amount is null)),
    sha256 text not null check(sha256 {SHA}),unique(alternative_id,sha256)""",
    )
    frozen("plan_snapshots")
    table(
        "observed_features",
        f"""snapshot_id uuid not null references intel.plan_snapshots on delete cascade,
    task text not null check(length(btrim(task)) between 1 and 300),task_key text not null check(task_key<>''),
    state text not null check(state in {STATE}),text text not null default '',
    quote_start int check(quote_start>=0),quote_end int,check((quote_start is null)=(quote_end is null)),
    check(quote_end>quote_start),check(state='unknown' or quote_start is not null),unique(snapshot_id,task_key)""",
    )
    table(
        "evidence",
        f"""{DECISION},kind text not null check(kind in ('release_note','pricing','docs','owner_note','interview','feedback','usage','research')),
    strength text not null check(strength in ('observed','independent','vendor','guess')),
    side text not null check(side in ('for','against','neutral')),title text not null check(length(btrim(title)) between 1 and 300),
    excerpt text not null check(length(excerpt)<=600),{URL},observed_on date not null,private boolean not null,
    artifact_id uuid references core.artifacts,handoff_id uuid references core.handoffs,from_agent text references core.agents,
    check((artifact_id is null)=(from_agent is null)),check(handoff_id is null or artifact_id is not null)""",
    )
    index("evidence", "decision_id")
    table(
        "origin_groups",
        f"""{DECISION},made_by text not null check(made_by in ('rule','owner')),
    reason text not null check(btrim(reason)<>''),unique(decision_id,id)""",
    )
    table(
        "feedback_imports",
        f"""{DECISION},asked_group text check(btrim(asked_group)<>''),asked_of int check(asked_of>0),
    check((asked_group is null)=(asked_of is null)),unique(decision_id,id)""",
    )
    table(
        "feedback_items",
        f"""{DECISION},import_id uuid not null,origin_id uuid not null,position int not null check(position>=0),
    {VERSION},text text not null check(btrim(text)<>''),author_ref text check(author_ref ~ '^[0-9a-f]{{32}}$'),
    source text not null check(btrim(source)<>''),{URL},posted_on date,
    kind text not null check(kind in ('request','usage','purchase','opinion','complaint')),
    private boolean not null,counterexample boolean not null,
    text_key text not null check(text_key {SHA}),url_key text check(url_key {SHA}),post_keys text[] not null,
    unique(import_id,position),unique(decision_id,id),
    foreign key(decision_id,import_id) references intel.feedback_imports(decision_id,id) on delete cascade,
    foreign key(decision_id,origin_id) references intel.origin_groups(decision_id,id)""",
    )
    index("feedback_items", "decision_id,origin_id")
    table(
        "clusters",
        f"""{DECISION},{VERSION},task text not null check(length(btrim(task)) between 1 and 300),
    {text("trigger_text", "friction", "consequence")},hidden boolean not null default false,unique(decision_id,id)""",
    )
    table(
        "memberships",
        """decision_id uuid not null,cluster_id uuid not null,item_id uuid not null unique,
    foreign key(decision_id,cluster_id) references intel.clusters(decision_id,id) on delete cascade,
    foreign key(decision_id,item_id) references intel.feedback_items(decision_id,id) on delete cascade""",
    )
    index("memberships", "cluster_id")
    table(
        "regroupings",
        f"""{DECISION},seq bigint generated always as identity,target text not null check(target in ('origins','clusters')),
    action text not null check(action in ('merge','split')),reason text not null check(btrim(reason)<>''),
    before jsonb not null check(jsonb_typeof(before)='object'),undone boolean not null default false""",
    )
    index("regroupings", "decision_id,target,seq")
    table(
        "memos",
        f"""{DECISION},number int not null check(number>0),sha256 text not null check(sha256 {SHA}),
    body jsonb not null check(jsonb_typeof(body)='object'),basis jsonb not null check(jsonb_typeof(basis)='object'),
    basis_sha256 text not null check(basis_sha256 {SHA}),unique(decision_id,number)""",
    )
    frozen("memos")
    # A snapshot that a memo is based on cannot be deleted.
    table(
        "memo_snapshots",
        """memo_id uuid not null references intel.memos on delete cascade,
    snapshot_id uuid not null references intel.plan_snapshots on delete restrict,unique(memo_id,snapshot_id)""",
    )
    table(
        "trials",
        f"""{DECISION},{VERSION},claim text not null check(btrim(claim)<>''),unit text not null,hours_cap numeric check(hours_cap>0),
    {text("success_if", "stop_if", "if_success", "if_failure", "prediction")},
    status text not null default 'proposed' check(status in ('proposed','running','closed','abandoned')),
    started_on date,closed_on date,result text,outcome text check(outcome in ('success','stop','inconclusive')),owner_decision text,
    check(status<>'running' or started_on is not null),
    check(started_on is null or (btrim(unit)<>'' and hours_cap is not null and btrim(success_if)<>'' and btrim(stop_if)<>''
      and btrim(if_success)<>'' and btrim(if_failure)<>'' and btrim(prediction)<>'')),
    check(status='closed' or outcome is null),check((status='closed')=(closed_on is not null)),check(closed_on>=started_on),
    check(status<>'closed' or (started_on is not null and outcome is not null and result is not null and btrim(result)<>''
      and owner_decision is not null and btrim(owner_decision)<>''))""",
    )
    index("trials", "decision_id")
    locked = "claim,unit,hours_cap,success_if,stop_if,if_success,if_failure,prediction"
    old, new = (
        ",".join(f"{p}.{c}" for c in [*locked.split(","), "started_on"])
        for p in ("old", "new")
    )
    frozen(
        "trials",
        "",
        f"when (old.status in ('closed','abandoned') or (old.started_on is not null and ({new}) is distinct from ({old})))",
    )
    table(
        "changes",
        f"""{DECISION},alternative_id uuid not null references intel.alternatives on delete cascade,
    before_id uuid not null references intel.plan_snapshots on delete cascade,
    after_id uuid not null references intel.plan_snapshots on delete cascade,check(before_id<>after_id),
    kind text not null check(kind in ('price','feature','text','cosmetic')),task text,
    before_text text not null,after_text text not null,consequential boolean not null,changes_decision boolean,
    check(consequential=(kind<>'cosmetic'))""",
    )
    index("changes", "decision_id")
    table(
        "suggestions",
        f"""{DECISION},run_id uuid not null unique references core.runs,
    part text not null check(part in ('memo','trial','clusters')),items jsonb not null default '[]' check(jsonb_typeof(items)='array'),
    dropped int not null default 0 check(dropped>=0),failure text""",
    )
    index("suggestions", "decision_id")
    # Turns a name into a reference that only this database can repeat.
    table("keys", "secret text not null check(length(secret)>=32),unique(workspace_id)")


def downgrade():
    op.execute("drop schema intel cascade")
