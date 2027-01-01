from datetime import timedelta
from hashlib import sha256
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query, Response
from pydantic import ValidationError

from atlas.core.auth import Once, digest, response
from atlas.core.db import (
    DATA,
    DB,
    WORKSPACE,
    Page,
    check,
    conflict,
    encode,
    execute,
    first,
    now,
    one,
    rows,
)
from atlas.core.jobs import RUN, audit
from atlas.core.models import (
    Activity,
    Approval,
    Artifact,
    Handoff,
    Home,
    Input,
    ListPage,
    Memory,
    MemoryInput,
    Notification,
    SearchHit,
    Transfer,
    Usage,
    UsageHistory,
)

router = APIRouter()
MEM = ",".join(Memory.model_fields)
ART = ",".join(Artifact.model_fields)
APP = ",".join(Approval.model_fields)
HAND = """id,sender as "from",recipient as "to",intent,note,expected_output,status,created_at,approval_id,parent_run_id,hop_count,
array(select artifact_id from core.handoff_artifacts where handoff_id=h.id order by artifact_id) as artifact_ids"""


def named(*versions) -> str:
    """A private memory keeps its subject out of the log, also when it was private
    before or becomes private now."""
    if any(v["sensitivity"] == "private" for v in versions):
        return "Private memory"
    return f'Memory "{versions[-1]["subject"]}"'


async def retrieve(db, agent, query="", project=None):
    return await rows(
        db,
        """select id,subject,claim,source from core.memories where workspace_id=:w and :agent=any(allowed_agents)
     and sensitivity='normal' and status='confirmed' and (valid_from is null or valid_from<=now()) and (valid_to is null or valid_to>now())
     and (project_id is null or project_id=:project) and strpos(lower(subject||' '||claim),lower(:q))>0 order by updated_at desc limit 10""",
        w=WORKSPACE,
        agent=agent,
        q=query,
        project=project,
    )


@router.get("/memories", response_model=ListPage[Memory])
async def memories(db: DB, page: Page):
    return await page.query(
        db, f"select {MEM} from core.memories order by created_at desc"
    )


@router.get(
    "/memories/export",
    response_class=Response,
    responses={200: {"content": {"application/x-ndjson": {}}}},
)
async def export_memories(db: DB):
    return Response(
        "".join(
            encode(r) + "\n" for r in await rows(db, f"select {MEM} from core.memories")
        ),
        media_type="application/x-ndjson",
    )


@router.post("/memories", response_model=Memory)
async def remember(db: DB, body: MemoryInput):
    data = body.model_dump()
    if body.kind == "episodic" and not body.valid_to:
        data["valid_to"] = now() + timedelta(days=180)
    other = await first(
        db,
        "select id from core.memories where lower(subject)=lower(:s) and claim<>:c and status='confirmed' and project_id is not distinct from cast(:p as uuid)",
        s=body.subject,
        c=body.claim,
        p=body.project_id,
    )
    if other:
        data.update(status="disputed", conflicts_with_id=other["id"])
    record = await one(
        db,
        f"insert into core.memories({','.join(data)},last_reviewed_at) values({','.join(':' + k for k in data)},now()) returning {MEM}",
        **data,
    )
    await audit(
        db,
        "created",
        "memory",
        record["id"],
        f"{named(record)} saved as {record['status']}",
    )
    return record


@router.patch("/memories/{id}", response_model=Memory)
async def revise_memory(id: UUID, body: dict, db: DB):
    old = await one(
        db, f"select {MEM} from core.memories where id=:id for update", id=id
    )
    check(body.pop("version", None), old["version"])
    try:
        data = MemoryInput.model_validate(
            {k: old[k] for k in MemoryInput.model_fields} | body
        ).model_dump()
    except ValidationError:
        raise HTTPException(422, "Invalid memory")
    await execute(db, "delete from core.sources where memory_id=:id", id=id)
    await audit(db, "updated", "memory", id, f"{named(old, data)} revised")
    return await one(
        db,
        f"update core.memories set {','.join(k + '=:' + k for k in data)},version=version+1,last_reviewed_at=now() where id=:id returning {MEM}",
        id=id,
        **data,
    )


@router.delete("/memories/{id}", status_code=204)
async def delete_memory(id: UUID, db: DB):
    await one(db, "delete from core.memories where id=:id returning id", id=id)
    await audit(db, "deleted", "memory", id, "Memory deleted")


async def artifact(
    db, agent, kind, title, content, run_id, mime="text/markdown", demo=False
):
    data = content.encode()
    h = sha256(data).hexdigest()
    root = DATA / "artifacts"
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    path = root / h
    if not path.exists():
        path.write_bytes(data)
    r = await one(
        db,
        f"""insert into core.artifacts(agent,kind,title,mime,size,sha256,is_demo,run_id)
    values(:a,:k,:t,:m,:size,:h,:d,:r) returning {ART}""",
        a=agent,
        k=kind,
        t=title,
        m=mime,
        size=len(data),
        h=h,
        d=demo,
        r=run_id,
    )
    await audit(db, "created", "artifact", r["id"], f'{agent.upper()} saved "{title}"')
    return r


@router.get("/artifacts", response_model=ListPage[Artifact])
async def artifacts(
    db: DB, page: Page, agent: str | None = None, kind: str | None = None
):
    return await page.query(
        db,
        f"select {ART} from core.artifacts where agent=coalesce(:a,agent) and kind=coalesce(:k,kind) order by created_at desc",
        a=agent,
        k=kind,
    )


@router.get("/artifacts/{id}", response_model=Artifact)
async def get_artifact(id: UUID, db: DB):
    return await one(db, f"select {ART} from core.artifacts where id=:id", id=id)


async def read_artifact(db, id, agent=None):
    item = await get_artifact(id, db)
    if (
        agent
        and agent != item["agent"]
        and not await first(
            db,
            """select h.id from core.handoffs h join core.handoff_artifacts ha on ha.handoff_id=h.id
      join core.approvals a on a.id=h.approval_id where a.status='approved' and h.recipient=:agent and ha.artifact_id=:id and h.hop_count=1""",
            agent=agent,
            id=id,
        )
    ):
        raise HTTPException(403, "Artifact outside agent scope")
    path = DATA / "artifacts" / item["sha256"]
    if (
        not path.exists()
        or sha256(data := path.read_bytes()).hexdigest() != item["sha256"]
    ):
        raise HTTPException(503, "Artifact missing or corrupt")
    return data, item


@router.get(
    "/artifacts/{id}/content",
    response_class=Response,
    responses={200: {"content": {"text/markdown": {}, "application/json": {}}}},
)
async def content(id: UUID, db: DB):
    data, item = await read_artifact(db, id)
    return Response(data, media_type=item["mime"])


@router.get("/handoffs", response_model=ListPage[Handoff])
async def handoffs(
    db: DB,
    page: Page,
    to: str | None = None,
    sender: str | None = Query(None, alias="from"),
):
    await expire(db)
    return await page.query(
        db,
        f"select {HAND} from core.handoffs h where sender=coalesce(:s,sender) and recipient=coalesce(:t,recipient) order by created_at desc",
        s=sender,
        t=to,
    )


@router.post("/handoffs", response_model=Handoff)
async def transfer(db: DB, body: Transfer, once: Once):
    if once.cached:
        return once.cached
    if body.hop_count != 1:
        conflict("Only one hop permitted")
    items = [await get_artifact(i, db) for i in sorted(set(body.artifact_ids))]
    sender = items[0]["agent"]
    if any(i["agent"] != sender for i in items) or body.to == sender:
        conflict()
    preview = body.model_dump(mode="json") | {
        "from": sender,
        "artifact_ids": [str(i["id"]) for i in items],
        "hashes": [i["sha256"] for i in items],
    }
    more = f" and {len(items) - 1} more" if len(items) > 1 else ""
    title = f'Share "{items[0]["title"]}"{more} with {body.to.upper()}'
    a = await one(
        db,
        """insert into core.approvals(agent,action,title,risk,preview,affected,payload_hash,expires_at,run_id)
    values(:s,'handoff',:title,'medium',:preview,:ids,:hash,now()+interval '24 hours',:run) returning id""",
        s=sender,
        title=title,
        preview=encode(preview),
        ids=preview["artifact_ids"],
        hash=digest(encode(preview)),
        run=items[0]["run_id"],
    )
    h = await one(
        db,
        """insert into core.handoffs(sender,recipient,intent,note,expected_output,approval_id,parent_run_id,hop_count)
    values(:s,:t,:i,:n,:e,:a,:r,1) returning id""",
        s=sender,
        t=body.to,
        i=body.intent,
        n=body.note,
        e=body.expected_output,
        a=a["id"],
        r=items[0]["run_id"],
    )
    for i in items:
        await execute(
            db,
            "insert into core.handoff_artifacts(handoff_id,artifact_id) values(:h,:i)",
            h=h["id"],
            i=i["id"],
        )
    await audit(
        db, "proposed", "handoff", h["id"], f"Asked to {title[0].lower()}{title[1:]}"
    )
    return await once.save(
        await one(db, f"select {HAND} from core.handoffs h where id=:id", id=h["id"])
    )


async def expire(db):
    await execute(
        db,
        """with expired as (update core.approvals set status='expired' where status='pending' and expires_at<=now() returning id)
    update core.handoffs set status='rejected' where approval_id in (select id from expired)""",
    )


@router.get("/approvals", response_model=ListPage[Approval])
async def approvals(db: DB, page: Page, status: str | None = None):
    await expire(db)
    return await page.query(
        db,
        f"select {APP} from core.approvals where status=coalesce(:s,status) order by created_at desc",
        s=status,
    )


class Decision(Input):
    decision: Literal["approve", "reject"]
    payload_hash: str
    note: str | None = None


@router.post("/approvals/{id}/decision", response_model=Approval)
async def decide(id: UUID, body: Decision, db: DB):
    a = await one(db, "select * from core.approvals where id=:id for update", id=id)
    if (
        a["status"] != "pending"
        or a["expires_at"] <= now()
        or a["payload_hash"] != body.payload_hash
        or digest(encode(a["preview"])) != body.payload_hash
    ):
        conflict("Expired, changed or already decided")
    approve = body.decision == "approve"
    if a["action"] == "handoff":
        h = await one(
            db,
            f"select {HAND} from core.handoffs h where approval_id=:id for update",
            id=id,
        )
        current = {
            k: h[k]
            for k in (
                "from",
                "to",
                "intent",
                "expected_output",
                "note",
                "hop_count",
                "artifact_ids",
            )
        }
        current["hashes"] = [
            (await get_artifact(i, db))["sha256"] for i in h["artifact_ids"]
        ]
        if digest(encode(current)) != body.payload_hash:
            conflict("Scope changed")
        if approve:
            # The owner approves the bytes, not only the stored checksum.
            for i in h["artifact_ids"]:
                try:
                    await read_artifact(db, i)
                except HTTPException:
                    conflict("A file to share is missing or has changed")
        await execute(
            db,
            "update core.handoffs set status=:s where approval_id=:id",
            id=id,
            s="accepted" if approve else "rejected",
        )
    from atlas.agents.plugin import plugins

    for plugin in plugins().values():
        if a["action"] not in plugin.decisions:
            continue
        if stale := await plugin.decisions[a["action"]](db, a, approve):
            await execute(
                db, "update core.approvals set status='expired' where id=:id", id=id
            )
            await audit(db, "expired", "approval", id, f"{a['title']}: expired")
            # Returned, not raised: a rollback would keep this approval open.
            return response(409, stale, "stale")
    decided = await one(
        db,
        f"update core.approvals set status=:s,note=:note where id=:id returning {APP}",
        id=id,
        note=body.note,
        s="approved" if approve else "rejected",
    )
    await audit(
        db, body.decision, "approval", id, f"{decided['title']}: {decided['status']}"
    )
    return decided


@router.get("/activity", response_model=ListPage[Activity])
async def activity(db: DB, page: Page):
    return await page.query(
        db,
        "select id,created_at as at,actor,action,entity_kind,entity_id,summary from core.activity order by created_at desc",
    )


@router.get("/usage", response_model=UsageHistory)
async def usage(db: DB, days: int = Query(30, ge=1, le=365)):
    return {
        "days": await rows(
            db,
            "select * from core.usage_daily where date>current_date-cast(:d as int) order by date",
            d=days,
        )
    }


@router.get("/notifications", response_model=ListPage[Notification])
async def notifications(db: DB, page: Page):
    return await page.query(
        db,
        """select id,'approval' kind,title,'/approvals' href,created_at as at from core.approvals where status='pending' and expires_at>now()
    union all select id,'run_failed',title,'/runs',finished_at from core.runs where status='failed'
    union all select (array_agg(id order by due_at))[1],'review_due',
    case count(*) when 1 then '1 review due' else count(*)||' reviews due' end,'/forge/review',max(due_at)
    from learn.review_items where due_at<=now() having count(*)>0 order by at desc""",
    )


@router.get("/search", response_model=ListPage[SearchHit])
async def search(q: str, db: DB, page: Page):
    return await page.query(
        db,
        """select * from (
    select 'artifact' kind,id,title,kind snippet,agent,'/artifacts/'||id href from core.artifacts
    union all select 'run',id,title,status,agent,'/runs/'||id from core.runs
    union all select 'memory',id,subject,left(claim,140),null,'/memory' from core.memories where sensitivity='normal'
    union all select 'dataset',id,name,origin,'lens','/lens/datasets' from eval.datasets
    ) s where strpos(lower(title||' '||snippet),lower(:q))>0 order by title,id""",
        q=q,
    )


@router.get("/home", response_model=Home)
async def home(db: DB):
    pending = (
        await one(
            db,
            "select count(*) n from core.approvals where status='pending' and expires_at>now()",
        )
    )["n"]
    actions = []
    if pending:
        actions.append(
            {
                "agent": "helm",
                "title": "Review requests",
                "detail": f"{pending} pending",
                "href": "/approvals",
            }
        )
    due = await first(db, "select id from learn.review_items where due_at<=now()")
    if due:
        actions.append(
            {
                "agent": "forge",
                "title": "Review a skill",
                "detail": "Practice is due",
                "href": "/forge/review",
            }
        )
    if not await first(db, "select id from learn.diagnostics"):
        actions.append(
            {
                "agent": "forge",
                "title": "Start diagnostic",
                "detail": "Choose a starting skill",
                "href": "/forge",
            }
        )
    from atlas.agents.plugin import plugins

    for plugin in plugins().values():
        if plugin.active and plugin.next_actions:
            actions.extend((await plugin.next_actions(db))[:3])
    return {
        "next_actions": actions,
        "approvals_pending": pending,
        "recent_artifacts": await rows(
            db, f"select {ART} from core.artifacts order by created_at desc limit 5"
        ),
        "recent_runs": await rows(
            db, f"select {RUN} from core.runs order by created_at desc limit 5"
        ),
        "usage_today": Usage.model_validate(
            await first(db, "select * from core.usage_daily where date=current_date")
            or {}
        ),
    }
