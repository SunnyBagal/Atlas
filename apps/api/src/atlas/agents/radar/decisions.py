"""Decisions, their history and the estimate of hours."""

from uuid import UUID

from fastapi import APIRouter

from atlas.core.auth import Once
from atlas.core.db import DB, Page, check, conflict, rows
from atlas.core.models import ListPage

from . import models as m
from . import rules
from . import store as s

router = APIRouter()


def columns(data: s.Row) -> s.Row:
    data = dict(data)
    if "user" in data:
        data["audience"] = data.pop("user")
    return data | (data.pop("objective", None) or {})


@router.get("/decisions", response_model=ListPage[m.IntelDecision])
async def decisions(db: DB, page: Page):
    found = await page.query(db, s.DECISION + " order by d.created_at desc,d.id")
    day = await s.today(db)
    return found | {"items": [s.decision_out(d, day) for d in found["items"]]}


@router.post("/decisions", response_model=m.IntelDecision)
async def open_decision(body: m.IntelDecisionInput, db: DB, once: Once):
    """Starts with the two alternatives that always exist: by hand, and nothing."""
    if once.cached:
        return once.cached
    d = await s.insert(db, "decisions", columns(body.model_dump()))
    for kind, name in (("manual", "Current workaround"), ("nothing", "Do nothing")):
        a = await s.insert(
            db, "alternatives", {"decision_id": d["id"], "name": name, "kind": kind}
        )
        await s.insert(
            db,
            "alternative_names",
            {
                "decision_id": d["id"],
                "alternative_id": a["id"],
                "position": 0,
                "name": name,
                "key": name.casefold(),
            },
        )
    await s.remember(db, d["id"], "opened", d["question"])
    await s.log(db, "created", "product_decision", d["id"])
    return await once.save(await s.get_decision(db, d["id"]))


@router.get("/decisions/{id}", response_model=m.IntelDecision)
async def read_decision(id: UUID, db: DB):
    return await s.get_decision(db, id)


@router.patch("/decisions/{id}", response_model=m.IntelDecision)
async def edit_decision(id: UUID, body: m.IntelDecisionPatch, db: DB):
    d = await s.own(db, id)
    check(body.version, d["version"])
    change = columns(s.sent(body))
    if d["status"] == "decided" and set(change) - {"revisit_when"}:
        conflict("Reopen the decision to change it", "decided")
    if (
        d["hypothesis_locked_at"]
        and change.get("hypothesis", d["hypothesis"]) != d["hypothesis"]
    ):
        conflict("The hypothesis is locked since the first evidence", "locked")
    if change:
        if "hypothesis" in change and d["hypothesis_locked_at"]:
            del change["hypothesis"]
        await s.update(db, "decisions", id, change)
        await s.log(db, "updated", "product_decision", id)
    return await s.get_decision(db, id)


@router.post("/decisions/{id}/decide", response_model=m.IntelDecision)
async def decide_decision(id: UUID, body: m.IntelDecide, db: DB):
    d = await s.own(db, id)
    if d["status"] == "decided":
        conflict("Reopen the decision first")
    await s.update(db, "decisions", id, body.model_dump() | {"status": "decided"})
    await s.remember(db, id, "decided", "Decided", **body.model_dump())
    await s.log(db, "decided", "product_decision", id)
    return await s.get_decision(db, id)


@router.post("/decisions/{id}/reopen", response_model=m.IntelDecision)
async def reopen_decision(id: UUID, body: m.IntelReason, db: DB):
    """The earlier answer stays in the history."""
    d = await s.own(db, id)
    if d["status"] != "decided":
        conflict("Only a decided question can be reopened")
    gone = dict.fromkeys(("recommendation", "reason", "wrong_if"))
    await s.update(db, "decisions", id, gone | {"status": "reopened"})
    await s.remember(db, id, "reopened", "Reopened", reason=body.reason)
    await s.log(db, "reopened", "product_decision", id)
    return await s.get_decision(db, id)


@router.get("/decisions/{id}/history", response_model=m.IntelHistory)
async def history(id: UUID, db: DB):
    await s.get_decision(db, id)
    found = await rows(
        db,
        "select id,created_at as at,action as kind,data from intel.decision_history where decision_id=:i order by seq desc",
        i=id,
    )
    return {"items": [h["data"] | h for h in found]}


@router.post("/decisions/{id}/estimate", response_model=m.IntelEstimate)
async def estimate(id: UUID, body: m.IntelEstimateInput, db: DB):
    d = await s.own(db, id)
    if d["status"] == "decided":
        conflict("Reopen the decision to change it", "decided")
    ceiling = None if d["hours_ceiling"] is None else float(d["hours_ceiling"])
    result = body.model_dump() | estimated(body, ceiling)
    await s.update(db, "decisions", id, {"estimate": result})
    return result


def estimated(body: m.IntelEstimateInput, ceiling: float | None) -> s.Row:
    build, saved, upkeep = (
        rules.Range(r.low, r.high)
        for r in (body.build_hours, body.saved_per_week, body.upkeep_per_week)
    )
    e = rules.estimate(build, saved, upkeep, ceiling)
    return {
        "net_per_week": {"low": e.net_low, "high": e.net_high},
        "break_even_weeks": {"low": e.weeks_low, "high": e.weeks_high},
        "verdict": e.verdict,
        "within_ceiling": e.within_ceiling,
        "text": e.text,
    }
