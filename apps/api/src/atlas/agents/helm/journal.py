"""Weekly reviews, decisions and the handoff board."""

from datetime import date, timedelta
from uuid import UUID

from fastapi import APIRouter

from atlas.core.auth import Once
from atlas.core.db import DB, Page, conflict, encode, first, now, one, rows
from atlas.core.jobs import RUN, audit
from atlas.core.models import ListPage
from atlas.core.records import HAND, expire, read_artifact

from .models import (
    Card,
    DecisionInput,
    DecisionPatch,
    DecisionRecord,
    HandoffTask,
    Result,
    ReviewFields,
    ReviewPatch,
    ReviewStart,
    Task,
    WeeklyReview,
)
from .plans import monday
from .review import Work, facts
from .store import insert, lock, revised, today, update, zone
from .work import create

router = APIRouter()
REVIEW = ",".join(WeeklyReview.model_fields)
DECISION = ",".join(DecisionRecord.model_fields)


async def measure(db, week: date) -> dict:
    found = await rows(
        db,
        """with w as (select t.id,t.title,t.status,t.due_on,(t.completed_at at time zone :tz)::date done_on,
        t.estimate_minutes estimate,t.completion_evidence evidence,coalesce(t.goal_id,p.goal_id) goal_id,
        exists(select 1 from chief.plan_items i join chief.day_plans d on d.id=i.plan_id
          where i.task_id=t.id and d.status='accepted' and d.day between :a and :b) planned,
        (select coalesce(sum(minutes),0)::int from chief.time_entries e where e.task_id=t.id and e.day between :a and :b) logged
        from chief.tasks t left join chief.projects p on p.id=t.project_id where not t.is_demo)
      select w.id::text,w.title,w.status,w.due_on,w.done_on,w.estimate,w.evidence,w.planned,w.logged,
        g.id::text goal_id,g.title goal_title from w left join chief.goals g on g.id=w.goal_id
      where planned or logged>0 or due_on between :a and :b or done_on between :a and :b order by w.id""",
        tz=(await zone(db)).key,
        a=week,
        b=week + timedelta(days=6),
    )
    return facts(week, [Work(**r) for r in found])


@router.get("/reviews", response_model=ListPage[WeeklyReview])
async def reviews(db: DB, page: Page):
    return await page.query(
        db, f"select {REVIEW} from chief.reviews order by week_start desc"
    )


async def get_review(db, id):
    return await one(db, f"select {REVIEW} from chief.reviews where id=:id", id=id)


@router.post("/reviews", response_model=WeeklyReview)
async def start_review(body: ReviewStart, db: DB):
    week = monday(body.week_start)
    if not await first(db, "select id from chief.reviews where week_start=:w", w=week):
        id = await insert(
            db,
            "reviews",
            {"week_start": week, "facts": encode(await measure(db, week))},
            "on conflict(workspace_id,week_start) do nothing",
        )
        if id:
            await audit(db, "created", "review", id, f"Review of {week} started")
    return await one(
        db, f"select {REVIEW} from chief.reviews where week_start=:w", w=week
    )


async def draft(db, id, version=None):
    old = await lock(db, "reviews", id, version)
    if old["status"] == "final":
        conflict("Review is final")
    return old


@router.patch("/reviews/{id}", response_model=WeeklyReview)
async def edit_review(id: UUID, body: ReviewPatch, db: DB):
    old = await draft(db, id, body.version)
    await update(db, "reviews", id, revised(ReviewFields, old, body))
    await audit(db, "updated", "review", id, f"Review of {old['week_start']} updated")
    return await get_review(db, id)


@router.post("/reviews/{id}/finalize", response_model=WeeklyReview)
async def finalize(id: UUID, db: DB):
    """Counts the week once more, then freezes it."""
    old = await draft(db, id)
    result = encode(await measure(db, old["week_start"]))
    await update(db, "reviews", id, {"status": "final", "facts": result})
    await audit(
        db, "finalized", "review", id, f"Review of {old['week_start']} finalized"
    )
    return await get_review(db, id)


@router.get("/decisions", response_model=ListPage[DecisionRecord])
async def decisions(db: DB, page: Page):
    return await page.query(
        db,
        f"select {DECISION} from chief.decisions order by decided_on desc,created_at desc,id",
    )


async def get_decision(db, id):
    return await one(db, f"select {DECISION} from chief.decisions where id=:id", id=id)


@router.post("/decisions", response_model=DecisionRecord)
async def add_decision(body: DecisionInput, db: DB):
    data = body.model_dump()
    data["decided_on"] = data["decided_on"] or await today(db)
    id = await insert(db, "decisions", data)
    await audit(db, "created", "decision", id, f'Decision "{body.title}" recorded')
    return await get_decision(db, id)


async def undecided(db, id, version=None):
    old = await lock(db, "decisions", id, version)
    if old["outcome"] is not None:
        conflict("The outcome is recorded, so this decision can no longer change")
    return old


@router.patch("/decisions/{id}", response_model=DecisionRecord)
async def edit_decision(id: UUID, body: DecisionPatch, db: DB):
    old = await undecided(db, id, body.version)
    data = revised(DecisionInput, old, body)
    data["decided_on"] = data["decided_on"] or old["decided_on"]
    await update(db, "decisions", id, data)
    await audit(db, "updated", "decision", id, f'Decision "{data["title"]}" updated')
    return await get_decision(db, id)


@router.post("/decisions/{id}/outcome", response_model=DecisionRecord)
async def record_outcome(id: UUID, body: Result, db: DB):
    old = await undecided(db, id)
    await update(db, "decisions", id, {"outcome": body.outcome, "outcome_at": now()})
    await audit(db, "reviewed", "decision", id, f'Outcome of "{old["title"]}" recorded')
    return await get_decision(db, id)


def link(row) -> str:
    waiting = row["status"] == "needs_approval" or not row["artifact_ids"]
    return "/approvals" if waiting else f"/artifacts/{row['artifact_ids'][0]}"


@router.get("/handoffs", response_model=ListPage[Card])
async def board(db: DB, page: Page):
    await expire(db)
    found = await page.query(
        db,
        f"""select {HAND},coalesce((select title from core.approvals a where a.id=h.approval_id),intent) title,
      (select t.id from chief.tasks t where t.source_kind='handoff' and t.source_external_id=h.id::text) task_id
      from core.handoffs h order by created_at desc,id""",
    )
    ids = [h["parent_run_id"] for h in found["items"] if h["parent_run_id"]]
    runs = {
        r["id"]: r
        for r in await rows(
            db, f"select {RUN} from core.runs where id=any(:ids)", ids=ids
        )
    }
    return found | {
        "items": [
            h | {"href": link(h), "run": runs.get(h["parent_run_id"])}
            for h in found["items"]
        ]
    }


@router.post("/handoffs/{id}/task", response_model=Task)
async def make_task(id: UUID, body: HandoffTask, db: DB, once: Once):
    """One task per accepted handoff. A repeat returns the same task."""
    if once.cached:
        return once.cached
    h = await one(db, f"select {HAND} from core.handoffs h where id=:id", id=id)
    if h["to"] != "helm" or h["status"] not in ("accepted", "completed"):
        conflict("Only a handoff that HELM accepted can become a task")
    for artifact in h["artifact_ids"]:
        await read_artifact(db, artifact, "helm")  # still the bytes that were approved
    source = {
        "agent": h["from"],
        "kind": "handoff",
        "external_id": str(id),
        "href": link(h),
    }
    data = body.model_dump() | {"status": "open"}
    return await once.save(await create(db, data, source, h["created_at"]))
