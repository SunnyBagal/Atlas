"""Tables for the content schema."""

from alembic import op

revision = "005"
down_revision = "004"

WORKSPACE = "240e6276-4ed8-4821-910b-1c75c3b117a4"
LISTS = (
    "topics",
    "tone",
    "avoid",
    "prefer_words",
    "never_words",
    "claim_boundaries",
)
MEASURES = ("impressions", "likes", "replies", "reposts", "clicks")
VERSION = "version int not null default 1 check(version>0)"
DEMO = "is_demo boolean not null default false"
TITLE = "title text not null check(length(btrim(title)) between 1 and 300)"
URL = "url text check(url ~* '^https?://' and length(url)<=2000)"
PRIVACY = "('private','ok_to_publish','unsure')"
SHA = "~ '^[0-9a-f]{64}$'"


def table(name, fields):
    op.execute(f"""create table content.{name} (
    id uuid primary key default gen_random_uuid(),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    workspace_id uuid not null default '{WORKSPACE}' references core.workspaces,
    {fields})""")
    op.execute(
        f"create trigger touch before update on content.{name} for each row execute function core.touch()"
    )


def index(name, columns, where="", unique=""):
    label = "_".join([name, *columns.replace(" desc", "").split(",")])
    op.execute(f"create {unique} index {label} on content.{name}({columns}) {where}")


def upgrade():
    op.execute("create schema content")
    table(
        "voice_profiles",
        f"""{VERSION},audience text not null default '',
    {",".join(f"{n} text[] not null default '{{}}'" for n in LISTS)},
    posts_per_week int check(posts_per_week between 0 and 100),
    x_limit int not null default 280 check(x_limit between 1 and 25000),
    unique(workspace_id)""",
    )
    table(
        "style_samples",
        f"{TITLE},{DEMO},text text not null check(btrim(text)<>''),approved boolean not null default false",
    )
    table(
        "ideas",
        f"""{VERSION},{TITLE},{DEMO},note text not null default '',audience text,angle text,topic text,
    privacy text not null default 'unsure' check(privacy in {PRIVACY}),
    status text not null default 'inbox' check(status in ('inbox','drafting','used','dropped')),
    duplicate_of uuid references content.ideas on delete set null,check(duplicate_of<>id)""",
    )
    # One artifact belongs to one idea, so a handoff cannot be used twice.
    table(
        "idea_sources",
        f"""idea_id uuid not null references content.ideas on delete cascade,position int not null,
    kind text not null check(kind in ('note','artifact','link')),{TITLE},
    artifact_id uuid references core.artifacts,{URL},from_agent text references core.agents,
    private boolean not null default false,
    check((kind='artifact')=(artifact_id is not null)),check((kind='link')=(url is not null)),
    check((kind='artifact')=(from_agent is not null)),
    unique(workspace_id,artifact_id)""",
    )
    # An idea with drafts cannot be deleted: its privacy protects them.
    table(
        "drafts",
        f"""{VERSION},{DEMO},idea_id uuid references content.ideas on delete restrict,
    format text not null check(format in ('post','thread','log','linkedin')),
    status text not null check(status in ('generating','editing','ready','published')),
    privacy text check(privacy in {PRIVACY}),instructions text not null default '',
    hooks jsonb not null default '[]' check(jsonb_typeof(hooks)='array'),chosen_hook_id uuid,
    content_sha256 text not null check(content_sha256 {SHA}),ready_sha256 text check(ready_sha256 {SHA}),
    provider text,model text,is_mock boolean not null default false,
    run_id uuid references core.runs on delete set null,
    check((idea_id is null)=(privacy is not null)),
    check((status in ('ready','published'))=(ready_sha256 is not null)),
    check(ready_sha256 is null or ready_sha256=content_sha256)""",
    )
    table(
        "draft_blocks",
        """draft_id uuid not null references content.drafts on delete cascade,position int not null check(position>0),
    text text not null,alt_text text,unique(draft_id,position) deferrable initially deferred""",
    )
    table(
        "draft_versions",
        f"""draft_id uuid not null references content.drafts on delete cascade,number int not null check(number>0),
    reason text not null,sha256 text not null check(sha256 {SHA}),
    blocks jsonb not null check(jsonb_typeof(blocks)='array'),unique(draft_id,number)""",
    )
    # A claim or flag outlives a removed block only inside one save.
    table(
        "claims",
        """draft_id uuid not null references content.drafts on delete cascade,
    block_id uuid not null references content.draft_blocks on delete cascade,
    position int not null,text text not null,
    kind text not null default 'unsorted' check(kind in ('measured','experience','opinion','hypothesis','unsorted')),
    status text not null default 'open' check(status in ('open','confirmed','reworded','stale')),
    source_artifact_id uuid references core.artifacts,source_url text check(source_url ~* '^https?://'),source_note text,
    mismatch text[] not null default '{}',mismatch_confirmed boolean not null default false,by_owner boolean not null default false,
    check(status<>'confirmed' or kind<>'unsorted'),
    check(status<>'confirmed' or mismatch='{}' or mismatch_confirmed),
    check(status<>'confirmed' or kind<>'measured' or num_nonnulls(source_artifact_id,source_url,source_note)>0)""",
    )
    table(
        "flags",
        """draft_id uuid not null references content.drafts on delete cascade,
    block_id uuid references content.draft_blocks on delete cascade,position int not null,
    kind text not null check(kind in ('secret','contact','private_path','private_source','never_word','hype','over_limit','missing_alt')),
    label text not null,start_at int,end_at int,fragment text not null default '',
    blocking boolean not null,resolved boolean not null default false,
    check(num_nulls(start_at,end_at) in (0,2)),check(start_at<=end_at),
    check(blocking=(kind in ('secret','private_source','over_limit'))),check(not(blocking and resolved))""",
    )
    table(
        "proposals",
        """draft_id uuid not null references content.drafts on delete cascade,block_id uuid not null,
    action text not null check(action in ('precise','evidence','shorten')),
    start_at int not null check(start_at>=0),end_at int not null,
    block_sha256 text not null,before text not null,after text,new_claims text[] not null default '{}',
    status text not null default 'generating' check(status in ('generating','open','accepted','rejected','stale')),
    provider text,model text,is_mock boolean not null default false,
    check(end_at>start_at),check(status in ('generating','stale') or after is not null)""",
    )
    table(
        "publications",
        f"""{DEMO},draft_id uuid references content.drafts on delete restrict,
    platform text not null check(platform in ('x','linkedin','other')),post_key text not null,post_id text,
    {URL.replace("url text", "url text not null")},published_on date not null,text_changed boolean not null,
    approved_sha256 text check(approved_sha256 {SHA}),
    check((draft_id is null)=(approved_sha256 is null)),check((platform='other')=(post_id is null)),
    unique(workspace_id,platform,post_key)""",
    )
    table(
        "editorial_slots",
        f"""{VERSION},{DEMO},day date not null,note text not null default '',
    draft_id uuid references content.drafts on delete set null,
    idea_id uuid references content.ideas on delete set null,check(num_nonnulls(draft_id,idea_id)<2)""",
    )
    table(
        "metric_snapshots",
        f"""publication_id uuid not null references content.publications on delete cascade,measured_on date not null,
    {",".join(f"{m} bigint check({m}>=0)" for m in MEASURES)},
    source text not null check(source in ('csv','manual')),
    check(num_nonnulls({",".join(MEASURES)})>0),unique(publication_id,measured_on)""",
    )
    table(
        "experiments",
        f"""{VERSION},{DEMO},hypothesis text not null check(btrim(hypothesis)<>''),
    one_change text not null check(btrim(one_change)<>''),measure text not null check(btrim(measure)<>''),
    needed_posts int not null check(needed_posts between 1 and 1000),
    status text not null default 'planned' check(status in ('planned','running','done','dropped')),
    result_note text not null default ''""",
    )
    index("ideas", "created_at desc")
    index("idea_sources", "idea_id")
    index("drafts", "updated_at desc")
    index("drafts", "idea_id")
    for name in ("claims", "flags", "proposals"):
        index(name, "draft_id")
    index(
        "proposals",
        "block_id",
        "where status in ('generating','open')",
        unique="unique",
    )
    index("publications", "published_on")
    index("publications", "draft_id")
    index("editorial_slots", "day")


def downgrade():
    op.execute("drop schema content cascade")
