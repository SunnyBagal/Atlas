"""Product documents, versioned brief and diagram, and decision records."""

from uuid import UUID

from fastapi import APIRouter
from sqlalchemy import text

from atlas.core.auth import Once
from atlas.core.db import DB, Page, check, conflict, encode, execute, first, one, rows
from atlas.core.models import ListPage
from atlas.core.records import ART

from . import models as m
from . import repos, rules
from . import store as s

router = APIRouter()


async def describe(db, products: list[s.Row]) -> list[s.Row]:
    grouped: dict[UUID, list[s.Row]] = {p["id"]: [] for p in products}
    if grouped:
        for task in await rows(
            db,
            s.WORK + " where w.product_id=any(cast(:ids as uuid[]))",
            ids=list(grouped),
        ):
            grouped[task["product_id"]].append(task)
    out = []
    for p in products:
        data = p | rules.summary(grouped[p["id"]])
        out.append({k: data[k] for k in m.BuildProduct.model_fields})
    await repos.file_states(db, [t for p in out for t in p["next_items"]])
    for p in out:
        p["next_items"] = [s.public_work(t) for t in p["next_items"]]
    return out


@router.get("/products", response_model=ListPage[m.BuildProduct])
async def products(db: DB, page: Page):
    result = await page.query(
        db, "select * from build.products order by updated_at desc,id"
    )
    result["items"] = await describe(db, result["items"])
    return result


@router.get("/products/{id}", response_model=m.BuildProduct)
async def product(id: UUID, db: DB):
    return (await describe(db, [await s.record(db, "products", id)]))[0]


@router.post("/products", response_model=m.BuildProduct)
async def create(body: m.BuildProductInput, db: DB, once: Once):
    if once.cached:
        return once.cached
    p = await s.insert(db, "products", body.model_dump())
    await s.log(db, "created", "product", p["id"])
    return await once.save((await describe(db, [p]))[0])


@router.patch("/products/{id}", response_model=m.BuildProduct)
async def change(id: UUID, body: m.BuildProductPatch, db: DB, once: Once):
    if once.cached:
        return once.cached
    old = await s.record(db, "products", id, True)
    data = s.merge(m.BuildProductInput, old, body)
    if "active_milestone_id" in body.model_fields_set:
        await s.pin(db, id, body.active_milestone_id, bump=False)
    await s.update(db, "products", id, data.model_dump())
    await s.log(db, "updated", "product", id)
    return await once.save(await product(id, db))


@router.get("/products/{id}/brief", response_model=m.BuildBrief)
async def read_brief(id: UUID, db: DB):
    await s.record(db, "products", id)
    current = await s.brief(db, id)
    questions, conflicts = rules.brief_review(
        m.BuildBriefData.model_validate(current["body"])
    )
    history = await rows(
        db,
        "select version as number,created_at,changed from build.briefs where product_id=:p and version<=:v order by version desc",
        p=id,
        v=current["version"],
    )
    return current["body"] | {
        "version": current["version"],
        "questions": [q.model_dump() for q in questions],
        "conflicts": [c.model_dump() for c in conflicts],
        "versions": history,
    }


async def revise(db, pid: UUID, body: m.BuildBriefWrite, basis: s.Row | None = None):
    old = await s.brief(db, pid)
    check(body.version, old["version"])
    data = old["body"]
    edits = body.model_dump(exclude_unset=True, exclude={"version"})
    changed = [k for k in edits if data[k] != edits[k]]
    if set(data["locked"]).intersection(changed if basis is None else edits):
        conflict("Unlock the field before editing it.", "locked")
    if basis is not None and any(data[k] != basis[k] for k in edits):
        conflict("Brief changed since the suggestion.", "text_changed")
    await s.insert(
        db,
        "briefs",
        {
            "product_id": pid,
            "version": body.version + 1,
            "body": data | edits,
            "changed": changed,
        },
    )
    await s.log(db, "revised", "brief", pid)


@router.put("/products/{id}/brief", response_model=m.BuildBrief)
async def write_brief(id: UUID, body: m.BuildBriefWrite, db: DB, once: Once):
    if once.cached:
        return once.cached
    await s.record(db, "products", id, True)
    await revise(db, id, body)
    return await once.save(await read_brief(id, db))


def render(data: s.Row, removed: list[UUID]) -> s.Row:
    description, warnings = rules.diagram_text(m.BuildDiagram.model_validate(data))
    return data | {"text": description, "warnings": warnings, "unlinked_tasks": removed}


@router.get("/products/{id}/architecture", response_model=m.BuildArchitecture)
async def architecture(id: UUID, db: DB):
    await s.record(db, "products", id)
    return render(await s.diagram(db, id), [])


async def replace(db, pid: UUID, body: m.BuildDiagram) -> s.Row:
    old = await s.diagram(db, pid)
    check(body.version, old["version"])
    nodes = {n.id for n in body.nodes}
    s.unique([n.id for n in body.nodes] + [e.id for e in body.edges])
    if any(e.source not in nodes or e.to not in nodes for e in body.edges):
        s.invalid("Connect edges to existing nodes.")
    # Retain reservations even after removal. A different product cannot reuse the ID.
    ids = {n.id: "node" for n in body.nodes} | {e.id: "edge" for e in body.edges}
    if ids:
        await db.execute(
            text(
                "insert into build.diagram_ids(product_id,id,kind) values(:p,:i,:k) on conflict do nothing"
            ),
            [{"p": pid, "i": i, "k": ids[i]} for i in sorted(ids)],
        )
        reserved = await rows(
            db,
            "select id,product_id,kind from build.diagram_ids where id=any(cast(:ids as uuid[]))",
            ids=list(ids),
        )
        if any(r["product_id"] != pid or r["kind"] != ids[r["id"]] for r in reserved):
            s.invalid("Component ID is already reserved.")
    removed = list({UUID(n["id"]) for n in old["nodes"]} - nodes)
    affected = await rows(
        db,
        """update build.work_items set component_ids=array(
        select v from unnest(component_ids) v where v<>all(cast(:ids as uuid[]))),
        version=version+1 where product_id=:p and component_ids && cast(:ids as uuid[]) returning id""",
        ids=removed,
        p=pid,
    )
    data = body.model_dump(mode="json", by_alias=True)
    data["version"] += 1
    await execute(
        db,
        """insert into build.architecture(product_id,version,nodes,edges) values(:p,:v,:n,:e)
     on conflict(product_id) do update set version=excluded.version,nodes=excluded.nodes,edges=excluded.edges""",
        p=pid,
        v=data["version"],
        n=encode(data["nodes"]),
        e=encode(data["edges"]),
    )
    await s.log(db, "updated", "architecture", pid)
    return render(data, [t["id"] for t in affected])


@router.put("/products/{id}/architecture", response_model=m.BuildArchitecture)
async def write_architecture(id: UUID, body: m.BuildDiagram, db: DB, once: Once):
    if once.cached:
        return once.cached
    await s.record(db, "products", id, True)
    return await once.save(await replace(db, id, body))


@router.get("/adrs", response_model=ListPage[m.BuildAdr])
async def decisions(product_id: UUID, db: DB, page: Page):
    return await page.query(
        db,
        "select * from build.adrs where product_id=:p order by number desc",
        p=product_id,
    )


@router.get("/adrs/{id}", response_model=m.BuildAdr)
async def decision(id: UUID, db: DB):
    return await s.record(db, "adrs", id)


async def validate_decision(db, data: m.BuildAdrInput):
    if data.status == "accepted" and (
        not (data.choice or "").strip() or not data.reason.strip()
    ):
        s.invalid("Acceptance needs a choice and a reason.")
    if data.supersedes:
        await s.relate(db, data.product_id, "adrs", [data.supersedes])
        old = await s.record(db, "adrs", data.supersedes)
        if old["status"] != "accepted":
            conflict("Only an accepted decision can be superseded.")
        if data.status == "accepted":
            await s.update(db, "adrs", data.supersedes, {"status": "superseded"})
            await s.log(db, "superseded", "adr", data.supersedes)


@router.post("/adrs", response_model=m.BuildAdr)
async def new_decision(body: m.BuildAdrInput, db: DB, once: Once):
    if once.cached:
        return once.cached
    await s.record(db, "products", body.product_id, True)
    await validate_decision(db, body)
    number = await one(
        db,
        "select coalesce(max(number),0)+1 as number from build.adrs where product_id=:p",
        p=body.product_id,
    )
    data = await s.insert(db, "adrs", body.model_dump() | number)
    await s.log(db, "created", "adr", data["id"])
    return await once.save(data)


@router.patch("/adrs/{id}", response_model=m.BuildAdr)
async def amend_decision(id: UUID, body: m.BuildAdrPatch, db: DB, once: Once):
    if once.cached:
        return once.cached
    await s.owner(db, "adrs", id)
    old = await decision(id, db)
    if old["status"] != "proposed":
        conflict("Supersede this decision to change it.")
    data = s.merge(m.BuildAdrInput, old, body)
    await validate_decision(db, data)
    await s.log(db, "updated", "adr", id)
    return await once.save(await s.update(db, "adrs", id, data.model_dump()))


APPROVED = """h.recipient='foundry' and h.status in ('accepted','completed')
    and h.hop_count=1 and p.status='approved'"""


@router.post(
    "/inbox/{handoff_id}/done",
    response_model=m.BuildHandled,
    responses={
        404: {"description": "No approved FOUNDRY handoff or no such destination."}
    },
)
async def handle(handoff_id: UUID, db: DB, body: m.BuildHandle | None = None):
    """Mark a handoff as handled. Repeated requests return the first result."""
    await one(
        db,
        f"""select h.id from core.handoffs h join core.approvals p on p.id=h.approval_id
        where h.id=:id and {APPROVED} for update of h""",
        id=handoff_id,
    )
    previous = await first(
        db, "select * from build.handled_handoffs where handoff_id=:id", id=handoff_id
    )
    if previous:
        return previous
    target = body or m.BuildHandle()
    if target.product_id:
        await s.record(db, "products", target.product_id)
    if target.work_item_id:
        await s.record(db, "work_items", target.work_item_id)
    item = await s.insert(
        db, "handled_handoffs", {"handoff_id": handoff_id, **target.model_dump()}
    )
    await s.log(db, "handled", "handoff", handoff_id)
    return item


@router.get("/inbox", response_model=ListPage[m.BuildInboxItem])
async def inbox(db: DB, page: Page):
    """Work of other agents that the owner approved for FOUNDRY, the newest first."""
    found = await page.query(
        db,
        f"""select h.id handoff_id,h.sender as "from",h.note,array_agg(x.artifact_id order by x.artifact_id) ids
    from core.handoffs h join core.approvals p on p.id=h.approval_id
    join core.handoff_artifacts x on x.handoff_id=h.id
    where {APPROVED} and not exists(select from build.handled_handoffs used where used.handoff_id=h.id)
    group by h.id order by h.created_at desc,h.id""",
    )
    ids = [i for item in found["items"] for i in item["ids"]]
    known = {
        a["id"]: a
        for a in await rows(
            db, f"select {ART} from core.artifacts where id=any(:ids)", ids=ids
        )
    }
    for item in found["items"]:
        item["artifacts"] = [known[i] for i in item.pop("ids")]
    return found
