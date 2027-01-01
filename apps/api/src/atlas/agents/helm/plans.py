"""Availability, day plans, the week and today. All choices come from planner.py."""

from collections.abc import Iterable
from dataclasses import dataclass, replace
from datetime import date, time, timedelta
from typing import Any
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException
from sqlalchemy import text

from atlas.core.auth import Once
from atlas.core.db import DB, Page, check, conflict, encode, execute, first, one, rows
from atlas.core.jobs import audit
from atlas.core.models import ListPage
from atlas.core.records import expire

from . import planner, store
from .models import (
    Availability,
    Day,
    DayAvailability,
    DayMinutes,
    Plan,
    PlanPatch,
    Propose,
    Today,
    WeekView,
)
from .planner import Block, bounds, compare, merged, minutes, overbooked, overlaps
from .store import LIVE, local, lock, today, update, zone
from .work import due_between

router = APIRouter()
DAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
DERIVED = ("commitment_overlap", "block_overlap", "overbooked")
PLAN = """id,version,day,number,status,capacity_minutes,rough,buffer_minutes,scheduled_minutes,
    overbooked_minutes,detail,basis"""


@router.get("/availability", response_model=Availability)
async def availability(db: DB):
    row = await first(db, "select * from chief.availability")
    if not row:
        return Availability().model_dump()
    start: time | None = row["day_start"]
    return {
        "version": row["version"],
        "weekly_minutes": {d: row[d] for d in DAYS},
        "day_start": start.strftime("%H:%M") if start else None,
        "buffer_percent": row["buffer_percent"],
    }


@router.put("/availability", response_model=Availability)
async def set_availability(body: Availability, db: DB):
    old = await first(db, "select version from chief.availability for update")
    check(body.version, old["version"] if old else 0)
    data = body.weekly_minutes.model_dump() | {
        "day_start": time.fromisoformat(body.day_start) if body.day_start else None,
        "buffer_percent": body.buffer_percent,
    }
    if old:
        sql = f"update chief.availability set {','.join(k + '=:' + k for k in data)},version=version+1 returning id"
    else:
        # Two first saves at once: the unique key turns the second into a 409.
        sql = f"insert into chief.availability({','.join(data)}) values({','.join(':' + k for k in data)}) returning id"
    row = await one(db, sql, **data)
    await audit(db, "updated", "availability", row["id"], "Weekly availability updated")
    return await availability(db)


async def capacity(db, days: list[date]) -> tuple[dict[date, dict], dict[str, Any]]:
    """Minutes per day and the weekly pattern. An override of null means unknown."""
    weekly = await availability(db)
    special = {
        r["day"]: r["minutes"]
        for r in await rows(
            db,
            "select day,minutes from chief.availability_days where day=any(:d)",
            d=days,
        )
    }
    return {
        d: {
            "minutes": special[d]
            if d in special
            else weekly["weekly_minutes"][DAYS[d.weekday()]],
            "overridden": d in special,
        }
        for d in days
    }, weekly


async def day_view(db, day: date):
    return (await capacity(db, [day]))[0][day] | {"date": day}


@router.put("/availability/{date}", response_model=DayAvailability)
async def override(date: Day, body: DayMinutes, db: DB):
    row = await one(
        db,
        """insert into chief.availability_days(day,minutes) values(:d,:m)
    on conflict(workspace_id,day) do update set minutes=excluded.minutes returning id""",
        d=date,
        m=body.minutes,
    )
    amount = "unknown" if body.minutes is None else f"{body.minutes} minutes"
    await audit(
        db, "updated", "availability", row["id"], f"Availability on {date}: {amount}"
    )
    return await day_view(db, date)


@router.delete("/availability/{date}", response_model=DayAvailability)
async def clear_override(date: Day, db: DB):
    row = await first(
        db, "delete from chief.availability_days where day=:d returning id", d=date
    )
    if row:
        await audit(
            db,
            "deleted",
            "availability",
            row["id"],
            f"Availability on {date} follows the weekly value again",
        )
    return await day_view(db, date)


async def candidates(db) -> tuple[list[planner.Task], dict[str, int]]:
    """Every unfinished task with the facts the planner needs, in one query."""
    tz = await zone(db)
    found = await rows(
        db,
        f"""select t.id::text,t.title,t.finish_condition,t.status,t.estimate_minutes as minutes,t.due_on,t.pinned,t.private,
      t.source_agent,t.source_at,t.version,case when g.status='active' then g.impact else 1 end impact,
      coalesce(p.status='paused' or g.status='paused',false) paused,
      coalesce(w.n,0) waiting_on,coalesce(u.n,0) unblocks
      from chief.tasks t left join chief.projects p on p.id=t.project_id
      left join chief.goals g on g.id=coalesce(t.goal_id,p.goal_id)
      left join (select d.task_id,count(*) n from chief.task_dependencies d join chief.tasks x on x.id=d.depends_on_id
        where x.status in {LIVE} group by 1) w on w.task_id=t.id
      left join (select d.depends_on_id,count(*) n from chief.task_dependencies d join chief.tasks x on x.id=d.task_id
        where x.status in {LIVE} group by 1) u on u.depends_on_id=t.id
      where t.status in {LIVE} order by t.id""",
    )
    versions = {t["id"]: t.pop("version") for t in found}
    tasks = []
    for t in found:
        at = t.pop("source_at")
        tasks.append(planner.Task(**t, source_on=local(at, tz) if at else None))
    return tasks, versions


async def fixed(db, start, end) -> list[dict[str, Any]]:
    return await rows(
        db,
        "select id::text,title,start_at,end_at,version from chief.commitments where start_at<:b and end_at>:a order by start_at,id",
        a=start,
        b=end,
    )


def commitment(row: dict[str, Any]) -> planner.Commitment:
    return planner.Commitment(row["id"], row["title"], row["start_at"], row["end_at"])


async def items(db, plans: list[UUID]) -> dict[UUID, list[Block]]:
    found: dict[UUID, list[Block]] = {p: [] for p in plans}
    for r in await rows(
        db,
        """select plan_id,id::text,kind,task_id::text,commitment_id::text,title,start_at,minutes,locked
    from chief.plan_items where plan_id=any(:p) order by plan_id,position""",
        p=plans,
    ):
        found[r.pop("plan_id")].append(Block(**r))
    return found


def view(plan: dict[str, Any], blocks: list[Block]) -> dict[str, Any]:
    keep = {k: v for k, v in plan.items() if k not in ("day", "detail", "basis")}
    return (
        keep
        | plan["detail"]
        | {
            "date": plan["day"],
            "blocks": [
                {
                    "id": b.id,
                    "kind": b.kind,
                    "task_id": b.task_id,
                    "title": b.title,
                    "start_at": b.start_at,
                    "minutes": b.minutes,
                    "locked": b.locked,
                }
                for b in blocks
            ],
        }
    )


async def views(db, plans: list[dict[str, Any]]) -> list[dict[str, Any]]:
    blocks = await items(db, [p["id"] for p in plans])
    return [view(p, blocks[p["id"]]) for p in plans]


@router.get("/plans", response_model=ListPage[Plan])
async def plans(db: DB, page: Page, date: Day | None = None):
    found = await page.query(
        db,
        f"select {PLAN} from chief.day_plans where day=coalesce(cast(:d as date),day) order by day desc,number desc",
        d=date,
    )
    return found | {"items": await views(db, found["items"])}


@router.get("/plans/{id}", response_model=Plan)
async def plan(id: UUID, db: DB):
    row = await one(db, f"select {PLAN} from chief.day_plans where id=:id", id=id)
    return (await views(db, [row]))[0]


async def serial(db, day: date) -> None:
    """One change to the plans of a day at a time."""
    await execute(
        db, "select pg_advisory_xact_lock(hashtext(:k))", k=f"chief.plan.{day}"
    )


async def live(db, day: date, status: str):
    return await first(
        db,
        f"select {PLAN} from chief.day_plans where day=:d and status=:s for update",
        d=day,
        s=status,
    )


def difference(base_id, base: list[Block], blocks: list[Block]):
    return {"base_plan_id": base_id} | compare(base, blocks)


@dataclass(frozen=True)
class Inputs:
    """Everything a plan is made from, except the clock."""

    day: planner.Day
    override: int | None
    tasks: list[planner.Task]
    versions: dict[str, int]
    commitments: list[dict[str, Any]]
    base: dict[str, Any] | None

    def basis(self, used: Iterable[str]) -> dict[str, Any]:
        """Stored with a proposal and compared whole on accept, so a new entry here
        is checked without further code. A task that is not ready has no version."""
        ready = {
            t.id
            for t in self.tasks
            if t.status == "open" and planner.withheld(t) is None
        }
        day = self.day
        return {
            "zone": day.zone.key,
            "override": self.override,
            "minutes": day.minutes,
            "day_start": day.day_start.isoformat() if day.day_start else None,
            "buffer_percent": day.buffer_percent,
            "spent": day.spent,
            "tasks": {i: self.versions[i] if i in ready else None for i in used},
            "commitments": {c["id"]: c["version"] for c in self.commitments},
            "base": [str(self.base["id"]), self.base["version"]] if self.base else None,
        }


async def gather(db, day: date, override: int | None) -> Inputs:
    """`override` is the available time the owner gave for this proposal only."""
    tz = await zone(db)
    known, weekly = await capacity(db, [day])
    start = weekly["day_start"]
    spent = await one(
        db,
        "select coalesce(sum(minutes),0)::int n from chief.time_entries where day=:d",
        d=day,
    )
    tasks, versions = await candidates(db)
    return Inputs(
        planner.Day(
            day,
            tz,
            known[day]["minutes"] if override is None else override,
            time.fromisoformat(start) if start else None,
            weekly["buffer_percent"],
            spent["n"],
        ),
        override,
        tasks,
        versions,
        await fixed(db, *bounds(day, tz)),
        await live(db, day, "accepted"),
    )


@router.post("/plans/propose", response_model=Plan)
async def propose(body: Propose, db: DB, once: Once):
    if once.cached:
        return once.cached
    day = body.date
    await serial(db, day)
    moment = store.now()
    inputs = await gather(db, day, body.minutes)
    is_today = local(moment, inputs.day.zone) == day
    if body.from_now and (not is_today or not body.minutes):
        raise HTTPException(
            422, "Time from now on needs minutes, and only today has it"
        )
    base = inputs.base
    before = (await items(db, [base["id"]]))[base["id"]] if base else []
    draft = planner.propose(
        replace(inputs.day, now=moment if is_today else None, from_now=body.from_now),
        inputs.tasks,
        [commitment(c) for c in inputs.commitments],
        [b for b in before if b.locked and b.kind != "commitment"],
    )
    blocks = [replace(b, id=str(uuid4())) for b in draft.blocks]
    await execute(
        db,
        "update chief.day_plans set status='discarded',version=version+1 where day=:d and status='proposed'",
        d=day,
    )
    detail = {
        "top_outcomes": draft.top_outcomes,
        "deferred": draft.deferred,
        "conflicts": draft.conflicts,
        "assumptions": draft.assumptions,
        "suggested_handoffs": draft.suggested_handoffs,
        "diff": difference(base["id"], before, blocks) if base else None,
    }
    basis = inputs.basis({b.task_id for b in blocks if b.task_id})
    row = await one(
        db,
        """insert into chief.day_plans(day,number,capacity_minutes,rough,buffer_minutes,scheduled_minutes,overbooked_minutes,detail,basis)
    values(:d,(select coalesce(max(number),0)+1 from chief.day_plans where day=:d),:c,:r,:b,:s,:o,:detail,:basis) returning id""",
        d=day,
        c=draft.capacity_minutes,
        r=draft.rough,
        b=draft.buffer_minutes,
        s=draft.scheduled_minutes,
        o=draft.overbooked_minutes,
        detail=encode(detail),
        basis=encode(basis),
    )
    if blocks:
        await db.execute(
            text(
                """insert into chief.plan_items(id,plan_id,position,kind,task_id,commitment_id,title,start_at,minutes,locked)
        values(:id,:plan,:position,:kind,:task_id,:commitment_id,:title,:start_at,:minutes,:locked)"""
            ),
            [
                vars(b) | {"plan": row["id"], "position": i}
                for i, b in enumerate(blocks)
            ],
        )
    await audit(
        db,
        "proposed",
        "plan",
        row["id"],
        f"Plan for {day} proposed with {sum(b.kind == 'task' for b in blocks)} tasks",
    )
    return await once.save(await plan(row["id"], db))


async def decide(db, id: UUID) -> dict[str, Any]:
    """Lock the day, then the plan. Only a proposal can be accepted or discarded."""
    row = await one(db, "select day from chief.day_plans where id=:id", id=id)
    await serial(db, row["day"])
    old = await lock(db, "day_plans", id)
    if old["status"] != "proposed":
        conflict(f"Plan is {old['status']}")
    return old


async def changed(db, old: dict[str, Any]) -> bool:
    """Read every input again and compare all of them. The clock is not an input."""
    basis = old["basis"]
    inputs = await gather(db, old["day"], basis.get("override"))
    return inputs.basis(basis["tasks"]) != basis


@router.post("/plans/{id}/accept", response_model=Plan)
async def accept(id: UUID, db: DB):
    old = await decide(db, id)
    if await changed(db, old):
        conflict(
            "Tasks, commitments or available time changed. Propose the plan again",
            "plan_stale",
        )
    await execute(
        db,
        "update chief.day_plans set status='superseded',version=version+1 where day=:d and status='accepted'",
        d=old["day"],
    )
    await update(db, "day_plans", id, {"status": "accepted"})
    await audit(db, "accepted", "plan", id, f"Plan for {old['day']} accepted")
    return await plan(id, db)


@router.post("/plans/{id}/discard", response_model=Plan)
async def discard(id: UUID, db: DB):
    old = await decide(db, id)
    await update(db, "day_plans", id, {"status": "discarded"})
    await audit(db, "discarded", "plan", id, f"Plan for {old['day']} discarded")
    return await plan(id, db)


def rearranged(blocks: list[Block], body: PlanPatch, window) -> list[Block]:
    """Apply owner edits. Clashes are allowed and shown, impossible ones are 422."""
    edits = {str(e.id): e for e in body.blocks}
    if len(edits) != len(body.blocks) or edits.keys() - {b.id for b in blocks}:
        raise HTTPException(422, "Blocks can be changed, not added or repeated")
    out: list[Block] = []
    for b in blocks:
        e = edits.get(b.id or "")
        if e:
            sent = e.model_dump(
                exclude_unset=True, include={"start_at", "minutes", "locked"}
            )
            # Only a start time can be cleared; null elsewhere means unchanged.
            sent = {k: v for k, v in sent.items() if v is not None or k == "start_at"}
            new = replace(b, **sent)
            if b.kind == "commitment" and new != b:
                raise HTTPException(422, "Change the commitment itself, not its block")
            if b.kind == "buffer" and new.locked:
                raise HTTPException(422, "A buffer cannot be locked")
            if (
                new != b
                and new.start_at
                and new.end_at
                and not (window[0] <= new.start_at and new.end_at <= window[1])
            ):
                raise HTTPException(422, "Keep the block inside its day")
            b = new
        out.append(b)
    timed = sorted((b for b in out if b.start_at), key=lambda b: b.start_at)  # type: ignore[arg-type,return-value]
    wanted = {i: e.position for i, e in edits.items() if e.position is not None}
    untimed = {b.id or "": b for b in out if not b.start_at}
    return timed + [untimed[i] for i in planner.reorder(list(untimed), wanted)]


@router.patch("/plans/{id}", response_model=Plan)
async def edit_plan(id: UUID, body: PlanPatch, db: DB):
    day = (await one(db, "select day from chief.day_plans where id=:id", id=id))["day"]
    await serial(db, day)
    old = await lock(db, "day_plans", id, body.version)
    if old["status"] not in ("proposed", "accepted"):
        conflict(f"Plan is {old['status']}")
    before = (await items(db, [id]))[id]
    blocks = rearranged(before, body, bounds(day, await zone(db)))
    known = old["capacity_minutes"]
    sums = planner.totals(
        blocks,
        None if known is None else max(0, known - old["basis"]["spent"]),
        sum(b.minutes for b in blocks if b.kind == "buffer"),
    )
    detail = old["detail"]
    size: dict[str | None, int] = {}
    for b in blocks:
        size[b.task_id] = size.get(b.task_id, 0) + b.minutes
    for o in detail["top_outcomes"]:
        o["minutes"] = o["components"]["effort"] = size.get(o["task_id"], o["minutes"])
    detail["conflicts"] = (
        [c for c in detail["conflicts"] if c["kind"] not in DERIVED]
        + overlaps(blocks)
        + overbooked(blocks, sums["overbooked_minutes"])
    )
    if detail["diff"]:
        base = UUID(detail["diff"]["base_plan_id"])
        detail["diff"] = difference(base, (await items(db, [base]))[base], blocks)
    if blocks:
        await db.execute(
            text(
                "update chief.plan_items set start_at=:start_at,minutes=:minutes,locked=:locked,position=:position where id=:id"
            ),
            [
                {
                    "id": b.id,
                    "start_at": b.start_at,
                    "minutes": b.minutes,
                    "locked": b.locked,
                    "position": i,
                }
                for i, b in enumerate(blocks)
            ],
        )
    await update(db, "day_plans", id, sums | {"detail": encode(detail)})
    await audit(db, "updated", "plan", id, f"Plan for {day} changed")
    return await plan(id, db)


def monday(day: date) -> date:
    if day.weekday():
        raise HTTPException(422, "Start on a Monday")
    return day


@router.get("/week", response_model=WeekView)
async def week(start: Day, db: DB):
    days = [monday(start) + timedelta(days=i) for i in range(7)]
    tz = await zone(db)
    known, _ = await capacity(db, days)
    accepted = {
        r["day"]: r
        for r in await rows(
            db,
            "select id,day,scheduled_minutes from chief.day_plans where status='accepted' and day=any(:d)",
            d=days,
        )
    }
    booked = [
        commitment(c)
        for c in await fixed(db, bounds(days[0], tz)[0], bounds(days[-1], tz)[1])
    ]
    due = await due_between(db, days[0], days[-1])
    out = []
    for d in days:
        spans = planner.clip(booked, bounds(d, tz))
        committed = minutes(merged((a, b) for _, a, b in spans))
        available = known[d]["minutes"]
        used = accepted[d]["scheduled_minutes"] if d in accepted else 0
        out.append(
            {
                "date": d,
                "capacity_minutes": available,
                "scheduled_minutes": used,
                "committed_minutes": committed,
                "overbooked_minutes": 0
                if available is None
                else max(0, committed + used - available),
                "plan_id": accepted[d]["id"] if d in accepted else None,
                "due": [t for t in due if t["due_on"] == d],
            }
        )
    return {"days": out}


async def pending(db) -> int:
    """Handoffs to HELM that wait for approval or have no task yet."""
    await expire(db)
    return (
        await one(
            db,
            """select count(*) n from core.handoffs h where recipient='helm' and (status='needs_approval' or status='accepted'
      and not exists(select 1 from chief.tasks t where source_kind='handoff' and source_external_id=h.id::text))""",
        )
    )["n"]


async def is_new(db, weekly: dict[str, Any]) -> bool:
    empty = all(v is None for v in weekly["weekly_minutes"].values())
    return empty and not await first(
        db, "select id from chief.goals where not is_demo limit 1"
    )


@router.get("/today", response_model=Today)
async def overview(db: DB):
    day = await today(db)
    known, weekly = await capacity(db, [day])
    found = await rows(
        db,
        f"select {PLAN} from chief.day_plans where day=:d and status in ('accepted','proposed')",
        d=day,
    )
    shown = {p["status"]: p for p in await views(db, found)}
    due = await due_between(db, None, day)
    return {
        "date": day,
        "availability": known[day] | {"weekly": weekly},
        "plan": shown.get("accepted"),
        "proposed": shown.get("proposed"),
        "overdue": [t for t in due if t["due_on"] < day],
        "due_today": [t for t in due if t["due_on"] == day],
        "follow_ups": await rows(
            db,
            f"""select title,due_on,coalesce(source_href,'/helm') href,source_agent agent from chief.tasks
      where source_kind='handoff' and status in {LIVE} order by due_on nulls last,created_at,id limit 50""",
        ),
        "pending_handoffs": await pending(db),
        "first_run": await is_new(db, weekly),
    }
