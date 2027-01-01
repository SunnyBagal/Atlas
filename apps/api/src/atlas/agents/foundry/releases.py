"""Append-only owner evidence and release snapshots. No commands are executed."""

import asyncio
from urllib.parse import urlsplit
from uuid import UUID

from fastapi import APIRouter

from atlas.core.auth import Once
from atlas.core.db import DB, Page, conflict, execute, one, rows
from atlas.core.models import Handoff, ListPage, Transfer
from atlas.core.records import artifact, transfer
from atlas.core.secrets import mask, scan

from . import context, repository, rules, work
from . import models as m
from . import store as s

router = APIRouter()
EVIDENCE = """select id,work_item_id,criterion_ids,kind,title,text,commit_hash as "commit",known,url,result,
created_at as attached_at,truncated from build.evidence"""


@router.get("/evidence", response_model=ListPage[m.BuildEvidence])
async def evidence(work_item_id: UUID, db: DB, page: Page):
    return await page.query(
        db,
        EVIDENCE + " where work_item_id=:i order by created_at desc,id",
        i=work_item_id,
    )


async def commit_known(db, pid: UUID, oid: str) -> bool | None:
    repos = await rows(
        db, "select path,device,inode from build.repos where product_id=:p", p=pid
    )
    outcomes = [
        await asyncio.to_thread(repository.known, r, oid.lower()) for r in repos
    ]
    if True in outcomes:
        return True
    return None if not outcomes or None in outcomes else False


def evidence_data(body: m.BuildEvidenceInput) -> s.Row:
    if body.kind == "test_output" and not (body.text or "").strip():
        s.invalid("Paste test output.")
    if body.kind == "commit" and not body.commit:
        s.invalid("Supply the commit hash.")
    if body.kind == "link" and not body.url:
        s.invalid("Supply the link.")
    if body.url:
        try:
            url = urlsplit(body.url)
            valid = (
                url.scheme in ("http", "https")
                and url.hostname
                and url.username is None
                and not scan(body.url)
            )
        except ValueError:
            valid = False
        if not valid:
            s.invalid("Use an HTTP or HTTPS link without credentials.")
    # Include lookahead for secrets spanning the byte boundary. Drop a partial
    # final line if there is more input than we can safely scan in one pass.
    raw = body.text
    if raw is not None and len(raw) > 131072:
        raw = raw[:131072].rpartition("\n")[0] or "[Long line omitted]"
    text = mask(raw).encode() if raw is not None else None
    return body.model_dump(exclude={"commit", "text", "title"}) | {
        "title": mask(body.title)[:300],
        "commit_hash": body.commit,
        "text": text[:65536].decode(errors="ignore") if text is not None else None,
        "truncated": raw != body.text or bool(text and len(text) > 65536),
    }


@router.post("/evidence", response_model=m.BuildEvidence)
async def attach(body: m.BuildEvidenceInput, db: DB, once: Once):
    if once.cached:
        return once.cached
    tid = body.work_item_id
    product = await s.owner(db, "work_items", tid)
    task = await one(db, s.WORK + " where w.id=:i", i=tid)
    s.unique(body.criterion_ids)
    if set(body.criterion_ids) - {UUID(c["id"]) for c in task["criteria"]}:
        s.invalid("Choose criteria on this work item.")
    data = evidence_data(body)
    if body.kind == "commit" and body.commit:
        data["known"] = await commit_known(db, product["id"], body.commit)
    saved = await s.insert(db, "evidence", data)
    await execute(
        db,
        "update build.criteria set evidence_id=:e where work_item_id=:t and id=any(cast(:ids as uuid[]))",
        e=saved["id"],
        t=tid,
        ids=body.criterion_ids,
    )
    status = task["status"]
    if status == "done" and body.result == "failed":
        status = "review"
        await work.reopen(db, task["milestone_id"])
    await s.update(db, "work_items", tid, {"status": status})
    await s.log(db, "attached", "evidence", saved["id"])
    return await once.save(await one(db, EVIDENCE + " where id=:i", i=saved["id"]))


def readiness(data: s.Row, tasks: list[s.Row]) -> s.Row:
    if data["shipped_on"]:
        return data | {"ready": True, "blockers": []}
    selected = [
        t
        for t in tasks
        if not data["milestone_id"] or t["milestone_id"] == data["milestone_id"]
    ]
    owner = [c | {"source": "owner", "ref": None} for c in data["checklist"]]
    return data | rules.release_state(selected, owner)


@router.get("/products/{id}/releases", response_model=ListPage[m.BuildRelease])
async def releases(id: UUID, db: DB, page: Page):
    result = await page.query(
        db,
        "select * from build.releases where product_id=:p order by created_at desc,id",
        p=id,
    )
    tasks = await s.tasks(db, id)
    result["items"] = [readiness(r, tasks) for r in result["items"]]
    return result


async def save_release(
    db, pid: UUID, data: m.BuildReleaseInput, rid: UUID | None = None
):
    if data.milestone_id:
        await s.relate(db, pid, "milestones", [data.milestone_id])
    ids = [c.id for c in data.checklist]
    s.unique(ids)
    tasks = await s.tasks(db, pid)
    if set(ids).intersection(UUID(c["id"]) for t in tasks for c in t["criteria"]):
        s.invalid("Only owner checklist items can be edited.")
    if rid:
        saved = await s.update(db, "releases", rid, data.model_dump())
    else:
        saved = await s.insert(db, "releases", data.model_dump() | {"product_id": pid})
    await s.log(db, "updated" if rid else "created", "release", saved["id"])
    return readiness(saved, tasks)


@router.post("/products/{id}/releases", response_model=m.BuildRelease)
async def new_release(id: UUID, body: m.BuildReleaseInput, db: DB, once: Once):
    if once.cached:
        return once.cached
    await s.record(db, "products", id, True)
    return await once.save(await save_release(db, id, body))


@router.patch("/releases/{id}", response_model=m.BuildRelease)
async def change_release(id: UUID, body: m.BuildReleasePatch, db: DB, once: Once):
    if once.cached:
        return once.cached
    product = await s.owner(db, "releases", id)
    old = await s.record(db, "releases", id)
    if old["shipped_on"]:
        conflict("Shipped releases are final.")
    return await once.save(
        await save_release(
            db, product["id"], s.merge(m.BuildReleaseInput, old, body), id
        )
    )


@router.post("/releases/{id}/ship", response_model=m.BuildRelease)
async def ship(id: UUID, db: DB, once: Once):
    if once.cached:
        return once.cached
    product = await s.owner(db, "releases", id)
    data = readiness(
        await s.record(db, "releases", id), await s.tasks(db, product["id"])
    )
    if not data["ready"]:
        s.invalid(
            "Release has unresolved checks.",
            "not_ready",
            {"blockers": data["blockers"]},
            409,
        )
    if not data["shipped_on"]:
        today = await one(
            db,
            "select (now() at time zone (settings->>'time_zone'))::date as shipped_on from core.preferences",
        )
        data = await s.update(
            db, "releases", id, today | {"checklist": data["checklist"]}
        )
        await s.log(db, "shipped", "release", id)
    return await once.save(readiness(data, []))


async def share(
    db,
    once: Once,
    body: m.BuildShare,
    kind: str,
    content: str,
    product: s.Row,
    name: str,
):
    title = context.share_title(product["name"], name)
    a = await artifact(
        db, "foundry", kind, title, content, None, demo=product["is_demo"]
    )
    return await transfer(
        db,
        Transfer(
            to=body.to,
            intent=title,
            artifact_ids=[a["id"]],
            note=context.prose(body.note),
            expected_output="Review the recorded outcome and identify any follow-up questions.",
        ),
        once,
    )


@router.post("/work/{id}/share", response_model=Handoff)
async def share_work(id: UUID, body: m.BuildShare, db: DB, once: Once):
    if once.cached:
        return once.cached
    if body.to in ("signal", "vector"):
        conflict("Only shipped releases can be shared with this agent.", "not_shipped")
    product = await s.owner(db, "work_items", id)
    task = await one(db, s.WORK + " where w.id=:i", i=id)
    content = await context.summary(db, product, task, body.note, release=False)
    return await share(db, once, body, "work_item", content, product, task["title"])


@router.post("/releases/{id}/share", response_model=Handoff)
async def share_release(id: UUID, body: m.BuildShare, db: DB, once: Once):
    if once.cached:
        return once.cached
    product = await s.owner(db, "releases", id)
    data = await s.record(db, "releases", id)
    if not data["shipped_on"] and body.to in ("signal", "vector"):
        conflict("Record shipment first.", "not_shipped")
    content = await context.summary(db, product, data, body.note, release=True)
    return await share(db, once, body, "release", content, product, data["name"])
