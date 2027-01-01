"""The application pipeline. ATLAS records what the owner did and never submits."""

from datetime import date, datetime, timedelta
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from atlas.core.auth import Once
from atlas.core.db import DB, Page, check, conflict, execute, first, one, rows
from atlas.core.jobs import audit
from atlas.core.models import Handoff, Input, ListPage, Transfer
from atlas.core.records import artifact, transfer

from .profile import Note
from .store import load_job, today

router = APIRouter()
Status = Literal[
    "saved", "preparing", "applied", "interview", "offer", "rejected", "withdrawn"
]
FINAL = ("rejected", "withdrawn")


class JobRef(BaseModel):
    id: UUID
    title: str
    employer: str


class ApplicationEvent(BaseModel):
    id: UUID
    source: Status | None = Field(alias="from")
    to: Status
    on: date
    note: str
    undone: bool
    created_at: datetime


class DraftSummary(BaseModel):
    id: UUID
    kind: Literal["resume", "cover", "outreach"]
    status: Literal["generating", "review", "final", "failed"]
    created_at: datetime


class Application(BaseModel):
    id: UUID
    version: int
    job: JobRef
    status: Status
    applied_on: date | None
    follow_up_on: date | None
    notes: str
    events: list[ApplicationEvent]
    drafts: list[DraftSummary]


APPLICATION = """select a.id,a.version,a.status,a.applied_on,a.follow_up_on,a.notes,
    jsonb_build_object('id',j.id,'title',j.title,'employer',j.employer) job
    from career.applications a join career.jobs j on j.id=a.job_id"""
# A stopped run leaves the row at 'generating'. The newest run tells the truth,
# also after a retry, which is a new run with the same payload.
DRAFT_STATUS = """case when d.status='generating' and (select r.status from core.jobs q join core.runs r on r.id=q.run_id
    where r.kind='career_draft' and q.payload->>'draft_id'=cast(d.id as text) order by r.created_at desc limit 1) in ('failed','cancelled')
    then 'failed' else d.status end"""


async def load(db, items):
    ids = [a["id"] for a in items]
    by_id = {a["id"]: a | {"events": [], "drafts": []} for a in items}
    for e in await rows(
        db,
        """select e.application_id,e.id,e.from_status as "from",e.to_status as "to",e.happened_on as "on",e.note,e.created_at,
    exists(select 1 from career.application_events x where x.reverses=e.id) undone
    from career.application_events e where application_id=any(:ids) order by seq""",
        ids=ids,
    ):
        by_id[e.pop("application_id")]["events"].append(e)
    for d in await rows(
        db,
        f"select d.application_id,d.id,d.kind,{DRAFT_STATUS} status,d.created_at from career.drafts d where application_id=any(:ids) order by d.created_at desc,d.id",
        ids=ids,
    ):
        by_id[d.pop("application_id")]["drafts"].append(d)
    return list(by_id.values())


async def get(db, id):
    return (await load(db, [await one(db, APPLICATION + " where a.id=:i", i=id)]))[0]


@router.get("/applications", response_model=ListPage[Application])
async def applications(db: DB, page: Page, status: Status | None = None):
    result = await page.query(
        db,
        APPLICATION
        + " where a.status=coalesce(cast(:s as text),a.status) order by a.follow_up_on nulls last,a.created_at desc,a.id",
        s=status,
    )
    result["items"] = await load(db, result["items"])
    return result


class ApplicationInput(Input):
    job_id: UUID


async def add_event(db, id, source, to, on, note, reverses=None):
    await execute(
        db,
        """insert into career.application_events(application_id,seq,from_status,to_status,happened_on,note,reverses)
    values(:a,(select coalesce(max(seq),0)+1 from career.application_events where application_id=:a),:f,:t,:on,:n,:r)""",
        a=id,
        f=source,
        t=to,
        on=on,
        n=note,
        r=reverses,
    )


@router.post("/applications", response_model=Application)
async def start(body: ApplicationInput, db: DB):
    """One application per job. Starting it again returns the existing one."""
    job = await one(
        db, "select title from career.jobs where id=:i for update", i=body.job_id
    )
    old = await first(
        db, "select id from career.applications where job_id=:j", j=body.job_id
    )
    if old:
        return await get(db, old["id"])
    row = await one(
        db,
        "insert into career.applications(job_id) values(:j) returning id",
        j=body.job_id,
    )
    await add_event(db, row["id"], None, "saved", await today(db), "")
    await audit(
        db,
        "created",
        "application",
        row["id"],
        f'Application for "{job["title"]}" started',
    )
    return await get(db, row["id"])


@router.get("/applications/{id}", response_model=Application)
async def application(id: UUID, db: DB):
    return await get(db, id)


class ApplicationPatch(Input):
    version: int
    follow_up_on: date | None = None
    notes: str = Field("", max_length=20000)


async def locked(db, id):
    return await one(
        db,
        "select a.*,j.title from career.applications a join career.jobs j on j.id=a.job_id where a.id=:i for update of a",
        i=id,
    )


@router.patch("/applications/{id}", response_model=Application)
async def edit(id: UUID, body: ApplicationPatch, db: DB):
    old = await locked(db, id)
    check(body.version, old["version"])
    data = {k: old[k] for k in ("follow_up_on", "notes")} | body.model_dump(
        exclude_unset=True, exclude={"version"}
    )
    await execute(
        db,
        "update career.applications set follow_up_on=:follow_up_on,notes=:notes,version=version+1 where id=:i",
        i=id,
        **data,
    )
    await audit(
        db, "updated", "application", id, f'Application for "{old["title"]}" edited'
    )
    return await get(db, id)


class Move(Input):
    to: Status
    on: date | None = None
    note: Note = ""


@router.post("/applications/{id}/events", response_model=Application)
async def move(id: UUID, body: Move, db: DB):
    old = await locked(db, id)
    if old["status"] in FINAL:
        conflict(f"This application is {old['status']}. Undo that first.")
    if body.to == old["status"]:
        conflict(f"This application is already {old['status']}")
    day = await today(db)
    on = body.on or day
    if on > day:
        raise HTTPException(422, "A status change cannot be in the future")
    await add_event(db, id, old["status"], body.to, on, body.note)
    await settle(db, id, body.to)
    said = (
        "marked applied by the owner" if body.to == "applied" else f"moved to {body.to}"
    )
    await audit(
        db, "moved", "application", id, f'Application for "{old["title"]}" {said}'
    )
    return await get(db, id)


# Events that still count: not an undo, and not undone.
LIVE = """e.reverses is null and not exists(select 1 from career.application_events x where x.reverses=e.id)"""


async def settle(db, id, status):
    """`applied_on` always follows from the history."""
    await execute(
        db,
        f"""update career.applications set status=:s,version=version+1,applied_on=(select e.happened_on from career.application_events e
    where e.application_id=:i and e.to_status='applied' and {LIVE} order by seq desc limit 1) where id=:i""",
        i=id,
        s=status,
    )


@router.post("/applications/{id}/undo", response_model=Application)
async def undo(id: UUID, db: DB):
    old = await locked(db, id)
    last = await first(
        db,
        f"select e.* from career.application_events e where e.application_id=:i and e.from_status is not null and {LIVE} order by seq desc limit 1",
        i=id,
    )
    if not last:
        conflict("There is nothing to undo")
    await add_event(
        db,
        id,
        last["to_status"],
        last["from_status"],
        await today(db),
        f"Undo: {last['to_status']}",
        last["id"],
    )
    await settle(db, id, last["from_status"])
    await audit(
        db,
        "undone",
        "application",
        id,
        f'Application for "{old["title"]}" moved back to {last["from_status"]}',
    )
    return await get(db, id)


# Sharing


class ShareNote(Input):
    note: Note = ""


@router.post("/applications/{id}/share", response_model=Handoff)
async def share(id: UUID, body: ShareNote, db: DB, once: Once):
    """Status and dates only: no notes, contacts, pay or resume text."""
    if once.cached:
        return once.cached
    a = await get(db, id)
    job = await load_job(db, a["job"]["id"])
    lines = [
        f"# Application: {job['title']} at {job['employer']}",
        "",
        f"Status: {a['status']}",
        f"Applied on: {a['applied_on'] or 'not applied'}",
        f"Follow up on: {a['follow_up_on'] or 'not set'}",
        f"Deadline: {job['closes_on'] or 'unknown'}",
        "",
        "## History",
    ]
    lines += [
        f"- {e['on']}: {e['to']}" + (" (undone)" if e["undone"] else "")
        for e in a["events"]
    ]
    lines += ["", "Recorded by the owner. ATLAS did not submit anything.", ""]
    item = await artifact(
        db,
        "vector",
        "application_summary",
        f"Application: {job['title']} at {job['employer']}",
        "\n".join(lines),
        None,
    )
    return await transfer(
        db,
        Transfer(
            to="helm",
            intent="Plan the next step of an application",
            artifact_ids=[item["id"]],
            note=body.note,
            expected_output="A task with a date",
        ),
        once,
    )


# Stats


class Period(BaseModel):
    start: date = Field(alias="from")
    to: date


class Rate(BaseModel):
    value: float | None
    numerator: int
    denominator: int


class Stats(BaseModel):
    period: Period
    saved: int
    applied: int
    responses: int
    interviews: int
    offers: int
    response_rate: Rate
    interview_rate: Rate


def rate(numerator, denominator):
    return {
        "value": round(numerator / denominator, 4) if denominator else None,
        "numerator": numerator,
        "denominator": denominator,
    }


async def stats_between(db, start: date, end: date):
    """Responses, interviews and offers count only applications sent in the
    period, so that each rate has the denominator it names."""
    row = await one(
        db,
        f"""with own as (select a.id,a.applied_on from career.applications a join career.jobs j on j.id=a.job_id where not j.is_demo),
    live as (select e.application_id,e.from_status,e.to_status,e.happened_on from career.application_events e join own on own.id=e.application_id where {LIVE}),
    sent as (select id from own where applied_on between :a and :b)
    select (select count(*) from live where from_status is null and happened_on between :a and :b) saved,
      (select count(*) from sent) applied,
      (select count(distinct id) from sent join live on application_id=id where to_status in ('interview','offer','rejected')) responses,
      (select count(distinct id) from sent join live on application_id=id where to_status='interview') interviews,
      (select count(distinct id) from sent join live on application_id=id where to_status='offer') offers""",
        a=start,
        b=end,
    )
    return row | {
        "period": {"from": start, "to": end},
        "response_rate": rate(row["responses"], row["applied"]),
        "interview_rate": rate(row["interviews"], row["applied"]),
    }


@router.get("/stats", response_model=Stats)
async def stats(
    db: DB,
    start: Annotated[date | None, Query(alias="from")] = None,
    to: date | None = None,
):
    """The last 90 days unless a period is given."""
    end = to or await today(db)
    begin = start or end - timedelta(days=90)
    if begin > end:
        raise HTTPException(422, "The period ends before it starts")
    return await stats_between(db, begin, end)
