"""What HELM's chat may see. Private records are left out, not blanked.

Plan texts that can quote other titles (conflicts, assumptions, diff) are never
passed on, because one of those titles may be private.
"""

from datetime import time, timedelta
from uuid import UUID

from fastapi import HTTPException

from atlas.core.db import first, one, rows

from . import planner, store
from .journal import get_decision, get_review
from .plans import capacity, commitment, fixed, is_new, monday, pending, plan
from .store import LIVE, get_task, today
from .work import get_goal

TASK = "id title finish_condition notes status blocked_reason project_id goal_id estimate_minutes actual_minutes due_on pinned completed_at completion_evidence is_demo".split()  # noqa: SIM905


async def public(db, ids) -> set[str]:
    """The given tasks that exist and are not private now."""
    return {
        r["id"]
        for r in await rows(
            db,
            "select id::text from chief.tasks where id=any(cast(:ids as uuid[])) and not private",
            ids=[str(i) for i in ids if i],
        )
    }


async def read_task(id: UUID | None, db):
    task = await get_task(db, id)  # type: ignore[arg-type]
    if task["private"]:
        raise HTTPException(403, "This task is private")
    open_ids = await public(db, task["depends_on"])
    return {k: task[k] for k in TASK} | {
        "depends_on": [i for i in task["depends_on"] if str(i) in open_ids]
    }


async def read_plan(id: UUID | None, db):
    p = await plan(id, db)  # type: ignore[arg-type]
    seen = await public(
        db,
        [
            x["task_id"]
            for part in ("blocks", "top_outcomes", "deferred")
            for x in p[part]
        ],
    )

    def allowed(items):
        return [x for x in items if x["task_id"] and str(x["task_id"]) in seen]

    return {
        k: p[k]
        for k in ("id", "date", "status", "capacity_minutes", "rough", "buffer_minutes")
    } | {
        "top_outcomes": allowed(p["top_outcomes"]),
        "blocks": [
            {k: b[k] for k in ("task_id", "title", "start_at", "minutes", "locked")}
            for b in allowed(p["blocks"])
        ],
        "deferred": allowed(p["deferred"]),
        "note": "Private tasks and all commitments are left out.",
    }


async def read_goal(id: UUID | None, db):
    return await get_goal(db, id)


async def read_review(id: UUID | None, db):
    r = await get_review(db, id)
    goals = r["facts"]["by_goal"]
    refs = [e["ref"].removeprefix("task:") for g in goals for e in g["evidence"]]
    seen = await public(db, refs)
    for g in goals:
        g["evidence"] = [
            e for e in g["evidence"] if e["ref"].removeprefix("task:") in seen
        ]
    # Free notes stay with the owner.
    return {k: v for k, v in r.items() if k != "notes"}


async def read_decision(id: UUID | None, db):
    return await get_decision(db, id)


async def read_tasks(id: UUID | None, db):
    if id:
        return await read_task(id, db)
    return await rows(
        db,
        f"""select id,title,finish_condition,status,estimate_minutes,due_on,pinned from chief.tasks
    where status in {LIVE} and not private order by pinned desc,due_on nulls last,created_at,id limit 30""",
    )


async def read_day(id: UUID | None, db):
    if id:
        return await read_plan(id, db)
    day = await today(db)
    found = await first(
        db,
        "select id from chief.day_plans where day=:d and status in ('accepted','proposed') order by status limit 1",
        d=day,
    )
    if not found:
        return {"date": day, "note": "There is no plan for this day."}
    return await read_plan(found["id"], db)


async def read_goals(id: UUID | None, db):
    if id:
        return await read_goal(id, db)
    return await rows(
        db,
        "select id,title,why,measure,target_on,status,impact from chief.goals where status in ('active','paused') order by impact desc,created_at,id limit 20",
    )


async def next_actions(db) -> list[dict]:
    """Counts only: Home shows them outside HELM, so no title is given."""

    def action(title, detail, href="/helm"):
        return {"agent": "helm", "title": title, "detail": detail, "href": href}

    tz = await store.zone(db)
    now = store.now()
    day = store.local(now, tz)
    known, weekly = await capacity(db, [day])
    if await is_new(db, weekly):
        return [action("Set up your week", "Add your available time and one goal")]
    n = await one(
        db,
        f"""select count(*) filter(where due_on<:d) late,count(*) filter(where due_on=:d) due,
      count(*) filter(where status='open') open,
      (select coalesce(sum(minutes),0) from chief.time_entries where day=:d) spent,
      exists(select 1 from chief.day_plans where day=:d and status='accepted') planned
      from chief.tasks where status in {LIVE}""",
        d=day,
    )
    out = []
    if n["late"] or n["due"]:
        out.append(
            action("Check deadlines", f"{n['due']} due today, {n['late']} overdue")
        )
    if n["open"] and not n["planned"]:
        start = weekly["day_start"]
        schedule = planner.Day(
            day,
            tz,
            known[day]["minutes"],
            time.fromisoformat(start) if start else None,
            weekly["buffer_percent"],
            n["spent"],
            now,
        )
        meetings = await fixed(db, *planner.bounds(day, tz))
        # Let the planner account for overrides, elapsed time and overlapping commitments.
        draft = planner.propose(schedule, [], [commitment(row) for row in meetings])
        reserved = planner.committed_minutes(draft.blocks)
        if (
            draft.capacity_minutes is None
            or draft.capacity_minutes > n["spent"] + reserved + draft.buffer_minutes
        ):
            out.append(
                action(
                    "Plan today",
                    planner.plural(n["open"], "open task") + " to choose from",
                )
            )
    if waiting := await pending(db):
        out.append(action("Sort handoffs", f"{waiting} waiting", "/helm/handoffs"))
    week = monday(day - timedelta(days=day.weekday() + 7))
    if not await first(
        db, "select id from chief.reviews where week_start=:w", w=week
    ) and await first(
        db,
        "select id from chief.day_plans where status='accepted' and day between :a and :b limit 1",
        a=week,
        b=week + timedelta(days=6),
    ):
        out.append(action("Review last week", f"Week of {week}"))
    return out
