"""Product planning and read-only repository metadata."""

from alembic import op

revision = "006"
down_revision = "005"
VERSION = "version integer not null default 1 check(version>0)"
TITLE = "title text not null check(length(btrim(title)) between 1 and 300)"
PRODUCT = "product_id uuid not null references build.products(id) on delete cascade"
ESTIMATE = """estimate jsonb check(estimate is null or
 (jsonb_typeof(estimate)='object' and estimate ?& array['low_hours','high_hours']
 and jsonb_typeof(estimate->'low_hours')='number' and jsonb_typeof(estimate->'high_hours')='number'
 and (estimate->>'low_hours')::numeric>=0 and (estimate->>'high_hours')::numeric>=(estimate->>'low_hours')::numeric))"""


def table(name, fields):
    op.execute(f"""create table build.{name}(
    id uuid primary key default gen_random_uuid(),
    created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
    workspace_id uuid not null default '240e6276-4ed8-4821-910b-1c75c3b117a4' references core.workspaces,
    {fields})""")
    op.execute(
        f"create trigger touch before update on build.{name} for each row execute function core.touch()"
    )


def upgrade():
    op.execute("create schema build")
    table(
        "products",
        f"""{VERSION},name text not null check(length(btrim(name)) between 1 and 300),outcome text,
    status text not null check(status in ('idea','active','paused','shipped','dropped')),active_milestone_id uuid,is_demo boolean not null default false""",
    )
    table(
        "briefs",
        f"""{PRODUCT},{VERSION},body jsonb not null check(jsonb_typeof(body)='object'),changed text[] not null,unique(product_id,version)""",
    )
    table(
        "milestones",
        f"""{PRODUCT},{VERSION},{TITLE},kind text not null check(kind in ('slice','prototype','mvp','later')),
    outcome text not null,stop_condition text not null,{ESTIMATE},due_on date,hours_available numeric check(hours_available>=0),
    status text not null check(status in ('planned','active','done','dropped')),unique(product_id,id)""",
    )
    op.execute(
        "alter table build.products add foreign key(id,active_milestone_id) references build.milestones(product_id,id)"
    )
    table(
        "architecture",
        f"""{PRODUCT} unique,{VERSION},nodes jsonb not null check(jsonb_typeof(nodes)='array'),edges jsonb not null check(jsonb_typeof(edges)='array')""",
    )
    table(
        "diagram_ids",
        f"""{PRODUCT},kind text not null check(kind in ('node','edge'))""",
    )
    table(
        "work_items",
        f"""{PRODUCT},{VERSION},{TITLE},milestone_id uuid,detail text not null,
    kind text not null check(kind in ('task','risk','debt','blocker')),status text not null check(status in ('backlog','ready','doing','review','done','cut')),
    priority int not null check(priority between 1 and 3),{ESTIMATE},files text[] not null,component_ids uuid[] not null,notes text not null,
    unique(product_id,id),foreign key(product_id,milestone_id) references build.milestones(product_id,id)""",
    )
    table(
        "dependencies",
        f"""{PRODUCT},item_id uuid not null,depends_on uuid not null,check(item_id<>depends_on),
    foreign key(product_id,item_id) references build.work_items(product_id,id) on delete cascade,
    foreign key(product_id,depends_on) references build.work_items(product_id,id),unique(item_id,depends_on)""",
    )
    table(
        "evidence",
        """work_item_id uuid not null references build.work_items on delete cascade,
    criterion_ids uuid[] not null check(cardinality(criterion_ids)>0),
    kind text not null check(kind in ('test_output','commit','link','owner')),
    title text not null check(btrim(title)<>''),text text check(octet_length(text)<=65536),
    commit_hash text,known boolean,url text,result text not null check(result in ('passed','failed')),truncated boolean not null,
    check(kind<>'commit' or commit_hash is not null),check(kind<>'link' or url is not null),
    check(kind<>'test_output' or length(btrim(text))>0 and text is not null),unique(work_item_id,id)""",
    )
    table(
        "criteria",
        """work_item_id uuid not null references build.work_items on delete cascade,position int not null check(position>=0),
    text text not null check(btrim(text)<>''),kind text not null check(kind in ('test','manual')),evidence_id uuid,
    foreign key(work_item_id,evidence_id) references build.evidence(work_item_id,id),unique(work_item_id,position)""",
    )
    table(
        "adrs",
        f"""{PRODUCT},{VERSION},{TITLE},number int not null check(number>0),context text not null,
    options jsonb not null check(jsonb_typeof(options)='array'),choice text,reason text not null,
    status text not null check(status in ('proposed','accepted','superseded')),supersedes uuid,revisit_when text not null,
    unique(product_id,number),unique(product_id,id),foreign key(product_id,supersedes) references build.adrs(product_id,id),
    check(supersedes<>id),check(status='proposed' or (choice is not null and btrim(choice)<>'' and btrim(reason)<>''))""",
    )
    table(
        "releases",
        f"""{PRODUCT},{VERSION},name text not null check(btrim(name)<>''),milestone_id uuid,
    checklist jsonb not null check(jsonb_typeof(checklist)='array'),shipped_on date,
    foreign key(product_id,milestone_id) references build.milestones(product_id,id)""",
    )
    table(
        "suggestions",
        f"""{PRODUCT},run_id uuid not null unique references core.runs,
    part text not null check(part in ('brief','slices','architecture','alternatives')),
    basis jsonb not null,items jsonb not null check(jsonb_typeof(items)='array')""",
    )
    table(
        "repos",
        f"""{PRODUCT},path text not null check(path like '/%'),device bigint not null,inode numeric not null,
    head text,branch text,dirty boolean,indexed_at timestamptz,skipped jsonb not null default '{{}}',languages jsonb not null default '{{}}',
    index_hash text,scan_id uuid references core.runs,last_error text,unique(product_id,path)""",
    )
    table(
        "file_index",
        """repo_id uuid not null references build.repos on delete cascade,path text not null check(path<>'' and path not like '/%'),
    size integer not null check(size between 0 and 1048576),sha256 text not null check(sha256 ~ '^[0-9a-f]{64}$'),language text,unique(repo_id,path)""",
    )
    op.execute(
        "create unique index one_active_milestone on build.milestones(product_id) where status='active'"
    )
    for idx in (
        "products(active_milestone_id)",
        "diagram_ids(product_id)",
        "work_items(milestone_id)",
        "work_items(product_id,status,priority)",
        "dependencies(depends_on)",
        "criteria(evidence_id)",
        "evidence(work_item_id,created_at)",
        "adrs(supersedes)",
        "releases(product_id,created_at)",
        "releases(milestone_id)",
        "suggestions(product_id,created_at)",
        "repos(scan_id)",
    ):
        op.execute(f"create index on build.{idx}")


def downgrade():
    op.execute("drop schema build cascade")
