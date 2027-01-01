"""Milestone planning and work transitions under the owning product lock."""

from uuid import UUID, uuid4

from fastapi import APIRouter
from sqlalchemy import text

from atlas.core.auth import Once
from atlas.core.db import DB, Page, check, conflict, execute, first, one, rows
from atlas.core.models import ListPage

from . import models as m
from . import repos, repository, rules
from . import store as s

router = APIRouter()


def milestone_view(data: s.Row, items: list[s.Row]) -> s.Row:
    full = data | rules.milestone(items, data["hours_available"])
    return m.BuildMilestone.model_validate(
        {k: full[k] for k in m.BuildMilestone.model_fields}
    ).model_dump(mode="json")


@router.get("/products/{id}/milestones", response_model=ListPage[m.BuildMilestone])
async def milestones(id: UUID, db: DB, page: Page):
    result = await page.query(
        db,
        "select * from build.milestones where product_id=:p order by created_at,id",
        p=id,
    )
    groups: dict[UUID, list[s.Row]] = {item["id"]: [] for item in result["items"]}
    for task in await rows(
        db,
        "select milestone_id,status,estimate from build.work_items where milestone_id=any(cast(:ids as uuid[]))",
        ids=list(groups),
    ):
        groups[task["milestone_id"]].append(task)
    result["items"] = [
        milestone_view(item, groups[item["id"]]) for item in result["items"]
    ]
    return result


async def save_milestone(
    db, product: s.Row, body: m.BuildMilestoneInput, mid: UUID | None = None
) -> s.Row:
    pid = product["id"]
    items = (
        await rows(
            db,
            "select id,status,estimate from build.work_items where milestone_id=:m",
            m=mid,
        )
        if mid
        else []
    )
    unfinished = [str(i["id"]) for i in items if i["status"] not in ("cut", "done")]
    if body.status == "done" and unfinished:
        s.invalid(
            "Finish or cut remaining work first.", "items_open", {"ids": unfinished}
        )
    if body.status == "active":
        await execute(
            db,
            """update build.milestones set status='planned',version=version+1
        where product_id=:p and status='active' and id is distinct from cast(:m as uuid)""",
            p=pid,
            m=mid,
        )
    if mid:
        data = await s.update(db, "milestones", mid, body.model_dump())
    else:
        data = await s.insert(db, "milestones", body.model_dump() | {"product_id": pid})
    if body.status == "active":
        await s.pin(db, pid, data["id"])
    elif mid and product["active_milestone_id"] == mid:
        await s.pin(db, pid, None)
    await s.log(db, "updated" if mid else "created", "milestone", data["id"])
    return milestone_view(data, items)


@router.post("/products/{id}/milestones", response_model=m.BuildMilestone)
async def new_milestone(id: UUID, body: m.BuildMilestoneInput, db: DB, once: Once):
    if once.cached:
        return once.cached
    p = await s.record(db, "products", id, True)
    return await once.save(await save_milestone(db, p, body))


@router.patch("/milestones/{id}", response_model=m.BuildMilestone)
async def change_milestone(id: UUID, body: m.BuildMilestonePatch, db: DB, once: Once):
    if once.cached:
        return once.cached
    p = await s.owner(db, "milestones", id)
    data = s.merge(m.BuildMilestoneInput, await s.record(db, "milestones", id), body)
    return await once.save(await save_milestone(db, p, data, id))


@router.post("/milestones/{id}/reduce", response_model=m.BuildProposal)
async def reduce(id: UUID, body: m.BuildTarget, db: DB):
    milestone = await s.record(db, "milestones", id)
    brief = (await s.brief(db, milestone["product_id"]))["body"]
    items = await rows(
        db, s.WORK + " where w.milestone_id=:m order by w.created_at,w.id", m=id
    )
    return rules.reduce_scope(
        items,
        body.hours if body.hours is not None else milestone["hours_available"],
        brief["must"],
        brief["later"],
    )


def guard_dependents(
    tasks: list[s.Row], selected: set[UUID], deleting: bool = False
) -> None:
    ids = [
        str(t["id"])
        for t in tasks
        if t["id"] not in selected
        and (deleting or t["status"] != "cut")
        and selected.intersection(t["depends_on"])
    ]
    if ids:
        s.invalid(
            "Other work depends on these items.", "has_dependents", {"ids": ids}, 409
        )


@router.post("/milestones/{id}/reduce/apply", response_model=m.BuildApplied)
async def apply(id: UUID, body: m.BuildApply, db: DB, once: Once):
    if once.cached:
        return once.cached
    p = await s.owner(db, "milestones", id)
    tasks = await s.tasks(db, p["id"])
    selected = [item.id for item in body.items]
    s.unique(selected)
    current = {t["id"]: t for t in tasks if t["milestone_id"] == id}
    changed = []
    for item in body.items:
        if item.id not in current:
            s.invalid("Choose items from this milestone.")
        task = current[item.id]
        check(item.version, task["version"])
        if task["status"] in ("cut", "done"):
            conflict("Only open items can be cut.")
        changed.append(
            {
                "id": item.id,
                "previous_status": task["status"],
                "version": item.version + 1,
            }
        )
    guard_dependents(tasks, set(selected))
    await execute(
        db,
        "update build.work_items set status='cut',version=version+1 where id=any(cast(:ids as uuid[]))",
        ids=selected,
    )
    await s.log(db, "reduced", "milestone", id)
    return await once.save({"items": changed})


@router.get("/work", response_model=ListPage[m.BuildWork])
async def work(
    db: DB,
    page: Page,
    product_id: UUID | None = None,
    status: m.WorkStatus | None = None,
):
    result = await page.query(
        db,
        s.WORK
        + " where w.product_id=coalesce(:p,w.product_id) and w.status=coalesce(:s,w.status) order by w.priority,w.created_at,w.id",
        p=product_id,
        s=status,
    )
    await repos.file_states(db, result["items"])
    result["items"] = [s.public_work(t) for t in result["items"]]
    return result


@router.get("/work/{id}", response_model=m.BuildWork)
async def item(id: UUID, db: DB):
    task = await one(db, s.WORK + " where w.id=:i", i=id)
    await repos.file_states(db, [task])
    return s.public_work(task)


async def reopen(db, mid: UUID | None):
    if mid:
        await execute(
            db,
            "update build.milestones set status='planned',version=version+1 where id=:m and status='done'",
            m=mid,
        )


def criteria_for(body: m.BuildWorkInput, old: s.Row | None) -> list[s.Row]:
    previous = {UUID(c["id"]): c for c in old["criteria"]} if old else {}
    criteria = []
    s.unique([c.id for c in body.criteria])
    for pos, c in enumerate(body.criteria):
        prior = previous.get(c.id)
        same = prior and (prior["text"], prior["kind"]) == (c.text, c.kind)
        criteria.append(
            c.model_dump()
            | {
                "position": pos,
                "evidence_id": prior["evidence_id"] if prior and same else None,
                "state": prior["state"] if prior and same else "open",
            }
        )
    return criteria


async def save_task(
    db, body: m.BuildWorkInput, old: s.Row | None = None, explicit_done: bool = False
):
    pid = body.product_id
    tid = old["id"] if old else uuid4()
    if old and old["product_id"] != pid:
        s.invalid("Cannot move work between products.")
    if body.milestone_id:
        await s.relate(db, pid, "milestones", [body.milestone_id])
    s.unique(body.component_ids)
    if body.component_ids:
        nodes = {UUID(n["id"]) for n in (await s.diagram(db, pid))["nodes"]}
        if set(body.component_ids) - nodes:
            s.invalid("Unknown component.")
    files = [f.path for f in body.files]
    s.unique(files)
    if any(
        not repository.safe_relative(f) or repository.private_name(f) for f in files
    ):
        s.invalid("Use safe relative filenames.")
    tasks = await s.tasks(db, pid)
    graph = {t["id"]: t["depends_on"] for t in tasks}
    graph[tid] = body.depends_on
    s.unique(body.depends_on)
    if set(body.depends_on) - graph.keys():
        s.invalid("Unknown dependency.")
    if rules.cycle(graph):
        conflict("Dependency cycle.", "dependency_cycle")
    if body.status == "cut":
        if old and old["status"] == "done":
            conflict("Completed work cannot be cut.")
        guard_dependents(tasks, {tid})
    elif any(t["status"] == "cut" and t["id"] in body.depends_on for t in tasks):
        conflict("Restore the cut dependency first.")
    criteria = criteria_for(body, old)
    if body.status == "ready" and not criteria:
        s.invalid("Add at least one criterion.", "criteria_needed")
    data = body.model_dump(exclude={"depends_on", "criteria", "files"}) | {
        "files": files
    }
    if body.status == "done" and (
        not criteria
        or any(c["state"] != "passed" or not c["evidence_id"] for c in criteria)
    ):
        if old and old["status"] == "done" and not explicit_done:
            data["status"] = "review"
        else:
            s.invalid("Every criterion needs passing evidence.", "evidence_needed")
    if data["status"] not in ("cut", "done"):
        await reopen(db, body.milestone_id)
    if old:
        await s.update(db, "work_items", tid, data)
        await execute(db, "delete from build.criteria where work_item_id=:i", i=tid)
        await execute(db, "delete from build.dependencies where item_id=:i", i=tid)
    else:
        await s.insert(db, "work_items", data | {"id": tid})
    if criteria:
        await db.execute(
            text("""insert into build.criteria(work_item_id,id,position,text,kind,evidence_id)
          values(:t,:id,:position,:text,:kind,:evidence_id)"""),
            [c | {"t": tid} for c in criteria],
        )
    if body.depends_on:
        await db.execute(
            text(
                "insert into build.dependencies(product_id,item_id,depends_on) values(:p,:i,:d)"
            ),
            [{"p": pid, "i": tid, "d": d} for d in body.depends_on],
        )
    await s.log(db, "updated" if old else "created", "work_item", tid)
    return await item(tid, db)


@router.post("/work", response_model=m.BuildWork)
async def new_item(body: m.BuildWorkInput, db: DB, once: Once):
    if once.cached:
        return once.cached
    await s.record(db, "products", body.product_id, True)
    return await once.save(await save_task(db, body))


@router.patch("/work/{id}", response_model=m.BuildWork)
async def change_item(id: UUID, body: m.BuildWorkPatch, db: DB, once: Once):
    if once.cached:
        return once.cached
    await s.owner(db, "work_items", id)
    old = await one(db, s.WORK + " where w.id=:i", i=id)
    inputs = old | {
        "files": [{"path": p} for p in old["files"]],
        "criteria": [
            {k: c[k] for k in m.BuildCriterionInput.model_fields}
            for c in old["criteria"]
        ],
    }
    return await once.save(
        await save_task(
            db, s.merge(m.BuildWorkInput, inputs, body), old, body.status == "done"
        )
    )


@router.delete("/work/{id}", status_code=204)
async def delete_item(id: UUID, db: DB):
    product = await s.owner(db, "work_items", id)
    guard_dependents(await s.tasks(db, product["id"]), {id}, True)
    if await first(
        db, "select id from build.evidence where work_item_id=:i limit 1", i=id
    ):
        conflict("Keep work with attached evidence.", "has_evidence")
    await one(db, "delete from build.work_items where id=:i returning id", i=id)
    await s.log(db, "deleted", "work_item", id)


@router.get("/work/{id}/prompt", response_model=m.BuildPrompt)
async def prompt(id: UUID, db: DB):
    task = await one(db, s.WORK + " where w.id=:i", i=id)
    commit = await repos.file_states(db, [task])
    brief = await s.brief(db, task["product_id"])
    adrs = await rows(
        db,
        "select number,choice,reason from build.adrs where product_id=:p and status='accepted' order by number",
        p=task["product_id"],
    )
    return rules.prompt(task, brief["body"], adrs, task["files"], commit)
