"""Alternatives, dated snapshots of their pages, and the matrix built from them."""

from typing import Any
from uuid import UUID, uuid5

from fastapi import APIRouter, Query

from atlas.core.auth import digest
from atlas.core.db import DB, Page, conflict, encode, execute, first, one, rows
from atlas.core.models import ListPage

from . import matrix, rules
from . import models as m
from . import store as s
from .matrix import same

router = APIRouter()
ALTERNATIVE = """select a.*,array(select n.name from intel.alternative_names n
where n.alternative_id=a.id and n.position>0 order by n.position) aliases from intel.alternatives a"""
SNAPSHOT = """select p.*,a.decision_id,d.is_demo from intel.plan_snapshots p
join intel.alternatives a on a.id=p.alternative_id join intel.decisions d on d.id=a.decision_id"""
QUOTE = """case when f.quote_start is not null then jsonb_build_object('start',f.quote_start,'end',f.quote_end,
'text',substr(p.text,f.quote_start+1,f.quote_end-f.quote_start)) end quote"""


@router.get("/alternatives", response_model=ListPage[m.IntelAlternative])
async def alternatives(decision_id: UUID, db: DB, page: Page):
    return await page.query(
        db,
        ALTERNATIVE + " where a.decision_id=:d order by a.created_at,a.id",
        d=decision_id,
    )


async def _save_names(db, decision_id: UUID, id: UUID, names: list[str]) -> None:
    keys = [same(n) for n in names]
    if len(set(keys)) != len(keys):
        s.refuse(409, "duplicate", "A name is used twice here")
    taken = await first(
        db,
        """select alternative_id,name from intel.alternative_names
    where decision_id=:d and alternative_id<>:a and key=any(:k)""",
        d=decision_id,
        a=id,
        k=keys,
    )
    if taken:
        s.refuse(
            409,
            "duplicate",
            "Another alternative already has this name",
            {"id": str(taken["alternative_id"])},
        )
    await execute(
        db, "delete from intel.alternative_names where alternative_id=:a", a=id
    )
    await s.insert_many(
        db,
        "alternative_names",
        [
            {
                "decision_id": decision_id,
                "alternative_id": id,
                "position": i,
                "name": n,
                "key": k,
            }
            for i, (n, k) in enumerate(zip(names, keys, strict=True))
        ],
    )


async def _one_nothing(db, decision_id: UUID, id: UUID) -> None:
    if await first(
        db,
        "select id from intel.alternatives where decision_id=:d and kind='nothing' and id<>:i",
        d=decision_id,
        i=id,
    ):
        s.refuse(409, "duplicate", "Doing nothing is already listed")


async def _still_needed(db, a: s.Row) -> None:
    """Doing nothing and working by hand are always part of the comparison."""
    others = await first(
        db,
        "select id from intel.alternatives where decision_id=:d and kind=:k and id<>:i",
        d=a["decision_id"],
        k=a["kind"],
        i=a["id"],
    )
    if a["kind"] == "nothing" or (a["kind"] == "manual" and not others):
        conflict("This alternative is part of every decision", "required")


async def _alternative(db, id: UUID) -> s.Row:
    return await one(db, ALTERNATIVE + " where a.id=:i", i=id)


@router.post("/alternatives", response_model=m.IntelAlternative)
async def add_alternative(body: m.IntelAlternativeInput, db: DB):
    await s.own(db, body.decision_id)
    if body.kind == "nothing":
        s.refuse(409, "duplicate", "Doing nothing is already listed")
    a = await s.insert(db, "alternatives", body.model_dump(exclude={"aliases"}))
    await _save_names(db, body.decision_id, a["id"], [body.name, *body.aliases])
    await s.log(db, "created", "alternative", a["id"])
    return await _alternative(db, a["id"])


@router.patch("/alternatives/{id}", response_model=m.IntelAlternative)
async def edit_alternative(id: UUID, body: m.IntelAlternativePatch, db: DB):
    decision, a = await s.owned(db, "alternatives", id, body.version)
    change = s.sent(body)
    aliases = change.pop("aliases", None)
    if change.get("kind", a["kind"]) != a["kind"]:
        await _still_needed(db, a)
        if change["kind"] == "nothing":
            await _one_nothing(db, decision["id"], id)
    a = await s.update(db, "alternatives", id, change)
    if aliases is None:
        aliases = (await _alternative(db, id))["aliases"]
    await _save_names(db, decision["id"], id, [a["name"], *aliases])
    await s.log(db, "updated", "alternative", id)
    return await _alternative(db, id)


@router.delete("/alternatives/{id}", status_code=204)
async def delete_alternative(id: UUID, db: DB):
    _, a = await s.owned(db, "alternatives", id)
    await _still_needed(db, a)
    if await first(
        db, "select id from intel.plan_snapshots where alternative_id=:i limit 1", i=id
    ):
        conflict("Delete its snapshots first", "has_sources")
    await execute(db, "delete from intel.alternatives where id=:i", i=id)
    await s.log(db, "deleted", "alternative", id)


# Snapshots


def snapshot_out(r: s.Row, day) -> s.Row:
    price = None
    if r["amount"] is not None:
        price = {k: r[k] for k in ("amount", "currency", "period", "per")}
    return r | {
        "price": price,
        "check": r["outcome"],
        "text": r["text"] if r["outcome"] == "ok" else None,
        "stale": rules.too_old(r["observed_on"], day, rules.STALE_SNAPSHOT),
    }


@router.get("/snapshots", response_model=ListPage[m.IntelSnapshot])
async def snapshots(
    db: DB,
    page: Page,
    decision_id: UUID | None = None,
    alternative_id: UUID | None = None,
):
    if (decision_id is None) == (alternative_id is None):
        s.refuse(422, "validation_error", "Name either a decision or an alternative")
    found = await page.query(
        db,
        SNAPSHOT
        + """ where a.decision_id=coalesce(cast(:d as uuid),a.decision_id) and a.id=coalesce(cast(:a as uuid),a.id)
    order by p.observed_on desc,p.created_at desc,p.id""",
        d=decision_id,
        a=alternative_id,
    )
    day = await s.today(db)
    return found | {"items": [snapshot_out(r, day) for r in found["items"]]}


@router.get("/snapshots/{id}", response_model=m.IntelSnapshot)
async def read_snapshot(id: UUID, db: DB):
    return snapshot_out(
        await one(db, SNAPSHOT + " where p.id=:i", i=id), await s.today(db)
    )


async def _own_alternative(db, id: UUID) -> s.Row:
    a = await one(db, "select decision_id from intel.alternatives where id=:i", i=id)
    return await s.own(db, a["decision_id"])


@router.post("/snapshots", response_model=m.IntelSnapshot)
async def add_snapshot(body: m.IntelSnapshotInput, db: DB):
    """What the owner saw on one day. It never changes afterwards."""
    decision = await _own_alternative(db, body.alternative_id)
    if body.observed_on > await s.today(db):
        s.refuse(422, "validation_error", "The day is in the future")
    data: s.Row = body.model_dump(exclude={"price", "check"})
    data["outcome"] = body.check
    price = body.price.model_dump() if body.price else {}
    for k in ("amount", "currency", "period", "per"):
        data[k] = price.get(k)
    # Everything counts: the same page on a later day is a new check.
    amount = None if data["amount"] is None else str(data["amount"].normalize())
    data["sha256"] = digest(encode(data | {"amount": amount}))
    old = await first(
        db,
        "select id from intel.plan_snapshots where alternative_id=:a and sha256=:h",
        a=body.alternative_id,
        h=data["sha256"],
    )
    if old:
        s.refuse(
            409, "duplicate", "This snapshot is already saved", {"id": str(old["id"])}
        )
    p = await s.insert(db, "plan_snapshots", data)
    await refresh_changes(db, decision["id"], body.alternative_id)
    await s.log(db, "created", "snapshot", p["id"])
    return await read_snapshot(p["id"], db)


@router.delete("/snapshots/{id}", status_code=204)
async def delete_snapshot(id: UUID, db: DB):
    """For a wrong paste. It takes its cells along."""
    p = await one(db, SNAPSHOT + " where p.id=:i", i=id)
    await s.own(db, p["decision_id"])
    if await first(
        db, "select id from intel.memo_snapshots where snapshot_id=:i limit 1", i=id
    ):
        conflict("A memo is based on this snapshot", "in_use")
    await one(db, "delete from intel.plan_snapshots where id=:i returning id", i=id)
    await refresh_changes(db, p["decision_id"], p["alternative_id"])
    await s.remember(
        db,
        p["decision_id"],
        "corrected",
        f"A snapshot of {p['observed_on']} was deleted",
    )
    await s.log(db, "deleted", "snapshot", id)


# Cells


async def _task_name(db, decision_id: UUID, task: str) -> str:
    """One row keeps one spelling."""
    row = await first(
        db,
        """select f.task from intel.observed_features f join intel.plan_snapshots p on p.id=f.snapshot_id
    join intel.alternatives a on a.id=p.alternative_id where a.decision_id=:d and f.task_key=:k
    order by f.created_at,f.id limit 1""",
        d=decision_id,
        k=same(task),
    )
    return row["task"] if row else task


@router.put("/features", response_model=m.IntelCellSource)
async def put_feature(body: m.IntelFeatureInput, db: DB):
    p = await one(db, SNAPSHOT + " where p.id=:i", i=body.snapshot_id)
    decision = await s.own(db, p["decision_id"])
    if p["outcome"] != "ok":
        conflict("This check failed, so it shows nothing", "failed_check")
    text, quote = body.text, body.quote
    if body.state == "unknown":
        text, quote = "", None
    elif not quote:
        s.refuse(422, "quote_needed", "Mark the words on the page that show this")
    cited = None
    if quote:
        cited = p["text"][quote.start : quote.end]
        if quote.end > len(p["text"]) or not cited.strip():
            s.refuse(422, "validation_error", "The quote is not on this page")
        if body.state == "unavailable" and not rules.states_absence(cited):
            s.refuse(
                422,
                "absence_not_stated",
                "The quote does not say that this is missing. If the page says nothing, it is unknown",
            )
    if body.state != "unknown":
        await s.lock_hypothesis(db, decision)
    task = await _task_name(db, decision["id"], body.task)
    await execute(
        db,
        """insert into intel.observed_features(snapshot_id,task,task_key,state,text,quote_start,quote_end)
    values(:s,:t,:k,:state,:text,:a,:b) on conflict(snapshot_id,task_key)
    do update set state=:state,text=:text,quote_start=:a,quote_end=:b""",
        s=body.snapshot_id,
        t=task,
        k=same(task),
        state=body.state,
        text=text,
        a=quote.start if quote else None,
        b=quote.end if quote else None,
    )
    await refresh_changes(db, decision["id"], p["alternative_id"])
    await s.log(db, "updated", "comparison", decision["id"])
    return {
        "snapshot_id": body.snapshot_id,
        "observed_on": p["observed_on"],
        "state": body.state,
        "text": text,
        "quote": quote and {"start": quote.start, "end": quote.end, "text": cited},
    }


OF_TASK = """snapshot_id in (select p.id from intel.plan_snapshots p join intel.alternatives a on a.id=p.alternative_id
where a.decision_id=:d) and task_key=:k"""


@router.patch("/decisions/{id}/tasks", status_code=204)
async def rename_task(id: UUID, body: m.IntelRename, db: DB):
    await s.own(db, id)
    old, new = same(body.old), same(body.new)
    if new != old and await first(
        db,
        f"select id from intel.observed_features where {OF_TASK} limit 1",
        d=id,
        k=new,
    ):
        s.refuse(409, "duplicate", "This row already exists")
    await one(
        db,
        f"update intel.observed_features set task=:t,task_key=:new where {OF_TASK} returning id",
        d=id,
        k=old,
        t=body.new,
        new=new,
    )
    await refresh_all_changes(db, id)


@router.delete("/decisions/{id}/tasks", status_code=204)
async def delete_task(id: UUID, db: DB, task: str = Query(min_length=1)):
    await s.own(db, id)
    await one(
        db,
        f"delete from intel.observed_features where {OF_TASK} returning id",
        d=id,
        k=same(task),
    )
    await refresh_all_changes(db, id)
    await s.remember(db, id, "corrected", "A row of the comparison was deleted")


# Matrix


def _price(r: s.Row) -> matrix.Price | None:
    if r["amount"] is None:
        return None
    return matrix.Price(r["amount"], r["currency"], r["period"], r["per"])


def _page(r: s.Row) -> matrix.Snapshot:
    return matrix.Snapshot(
        str(r["id"]),
        str(r["alternative_id"]),
        r["observed_on"],
        r["created_at"],
        r["plan"],
        r["region"],
        r["user_type"],
        r["outcome"] == "ok",
        r["failure"],
        _price(r),
    )


async def _features(db, where: str, **params) -> list[matrix.Feature]:
    return [
        matrix.Feature(
            str(f["snapshot_id"]), f["task"], f["state"], f["text"], f["quote"]
        )
        for f in await rows(
            db,
            f"""select f.snapshot_id,f.task,f.state,f.text,{QUOTE} from intel.observed_features f
    join intel.plan_snapshots p on p.id=f.snapshot_id join intel.alternatives a on a.id=p.alternative_id
    where {where} order by f.created_at,f.id""",
            **params,
        )
    ]


async def load_matrix(db, id: UUID, only_differences: bool = False) -> dict[str, Any]:
    known = {
        str(a["id"]): a
        for a in await rows(
            db,
            ALTERNATIVE + " where a.decision_id=:d order by a.created_at,a.id",
            d=id,
        )
    }
    pages = await rows(
        db,
        """select p.id,p.alternative_id,p.observed_on,p.created_at,p.plan,p.region,p.user_type,p.outcome,p.failure,
    p.amount,p.currency,p.period,p.per from intel.plan_snapshots p join intel.alternatives a on a.id=p.alternative_id
    where a.decision_id=:d""",
        d=id,
    )
    built = matrix.build(
        [
            matrix.Alternative(key, a["name"], a["kind"], i)
            for i, (key, a) in enumerate(known.items())
        ],
        [_page(p) for p in pages],
        await _features(db, "a.decision_id=:d", d=id),
        await s.today(db),
        only_differences,
    )
    for c in built["columns"]:
        c["alternative"] = known[c["alternative_id"]]
    return built


@router.get("/decisions/{id}/matrix", response_model=m.IntelMatrix)
async def read_matrix(id: UUID, db: DB, only_differences: bool = False):
    await s.get_decision(db, id)
    return await load_matrix(db, id, only_differences)


# Changes

CHANGE = """select c.*,a.name,b.observed_on before_on,p.observed_on after_on,p.plan,p.region,p.user_type
from intel.changes c join intel.alternatives a on a.id=c.alternative_id
join intel.plan_snapshots b on b.id=c.before_id join intel.plan_snapshots p on p.id=c.after_id"""


async def refresh_all_changes(db, decision_id: UUID) -> None:
    for a in await rows(
        db, "select id from intel.alternatives where decision_id=:d", d=decision_id
    ):
        await refresh_changes(db, decision_id, a["id"])


async def refresh_changes(db, decision_id: UUID, alternative_id: UUID) -> None:
    """Compare the newest good page of each scope with the newest of an earlier day.

    A failed check is never a change. What the owner has marked stays listed.
    """
    pages = await rows(
        db,
        "select * from intel.plan_snapshots where alternative_id=:a and outcome='ok'",
        a=alternative_id,
    )
    by_id = {str(p["id"]): p for p in pages}
    scopes: dict[tuple, list[matrix.Snapshot]] = {}
    for x in sorted(map(_page, pages), key=lambda x: x.age, reverse=True):
        scopes.setdefault(x.scope, []).append(x)
    features = await _features(db, "a.id=:a", a=alternative_id)
    found = []
    for same_scope in scopes.values():
        after = same_scope[0]
        before = next(
            (x for x in same_scope if x.observed_on < after.observed_on), None
        )
        if not before:
            continue
        old, new = (
            matrix.Page(
                by_id[x.id]["text"],
                x.price,
                tuple(f for f in features if f.snapshot_id == x.id),
            )
            for x in (before, after)
        )
        for c in matrix.changes(old, new):
            # The same difference keeps its ID, and with it the owner's answer.
            name = "\x1f".join([before.id, c.kind, same(c.task), c.before, c.after])
            found.append(
                {
                    "id": uuid5(UUID(after.id), name),
                    "decision_id": decision_id,
                    "alternative_id": alternative_id,
                    "before_id": before.id,
                    "after_id": after.id,
                    "kind": c.kind,
                    "task": c.task,
                    "before_text": c.before,
                    "after_text": c.after,
                    "consequential": c.kind != "cosmetic",
                }
            )
    await execute(
        db,
        "delete from intel.changes where alternative_id=:a and changes_decision is null and not id=any(cast(:ids as uuid[]))",
        a=alternative_id,
        ids=[c["id"] for c in found],
    )
    kept = {
        r["id"]
        for r in await rows(
            db, "select id from intel.changes where alternative_id=:a", a=alternative_id
        )
    }
    await s.insert_many(db, "changes", [c for c in found if c["id"] not in kept])


def change_out(c: s.Row) -> s.Row:
    return c | {
        "alternative": {"id": c["alternative_id"], "name": c["name"]},
        "scope": {k: c[k] for k in ("plan", "region", "user_type")},
        **{
            side: {
                "snapshot_id": c[f"{side}_id"],
                "observed_on": c[f"{side}_on"],
                "text": c[f"{side}_text"],
            }
            for side in ("before", "after")
        },
    }


@router.get("/changes", response_model=ListPage[m.IntelChange])
async def changes(decision_id: UUID, db: DB, page: Page):
    found = await page.query(
        db,
        CHANGE
        + " where c.decision_id=:d order by c.consequential desc,p.observed_on desc,c.kind,c.task,c.id",
        d=decision_id,
    )
    return found | {"items": [change_out(c) for c in found["items"]]}


@router.patch("/changes/{id}", response_model=m.IntelChange)
async def mark_change(id: UUID, body: m.IntelChangePatch, db: DB):
    decision, c = await s.owned(db, "changes", id)
    await execute(
        db,
        "update intel.changes set changes_decision=:v where id=:i",
        v=body.changes_decision,
        i=id,
    )
    if body.changes_decision and not c["changes_decision"]:
        name = (await one(db, CHANGE + " where c.id=:i", i=id))["name"]
        await s.remember(
            db, decision["id"], "change_marked", f"A change of {name} affects this"
        )
    await s.log(db, "updated", "change", id)
    return change_out(await one(db, CHANGE + " where c.id=:i", i=id))


def stamp(built: dict[str, Any]) -> str:
    """Hash of what the matrix says. Growing old alone changes nothing."""
    plain = {
        "columns": [
            [c["key"], c["alternative"]["name"], c["snapshot"] and c["snapshot"]["id"]]
            for c in built["columns"]
        ],
        "rows": built["rows"],
        "prices": built["prices"],
    }
    return digest(encode(plain))
