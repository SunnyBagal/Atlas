"""Traces of real runs: what took time and what failed. Labels and numbers only."""

from datetime import datetime
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Query, Response

from atlas.core.assist import CHECK
from atlas.core.db import DB, Page, conflict, now, one, rows
from atlas.core.jobs import SAVING
from atlas.core.models import ListPage, Slug

from . import models as m
from . import paths, trace
from . import store as s

router = APIRouter()
# The kind of failure of a run `r`. Runs from before LOOM have only their code. A run
# that succeeded although a step failed keeps the kind of its last failed step.
FAILURE = f"""case when r.status='succeeded' then (select case when x.kind='model' then 'model_error'
  when x.kind='tool' then 'tool_error' when x.label='{CHECK}' then 'invalid_output' else 'other' end
  from architect.spans x where x.run_id=r.id and x.state='failed' and x.label<>'{SAVING}'
  order by x.started_at desc,x.id limit 1)
when r.status='failed' then coalesce(r.failure,case when r.error->>'code'='timeout' then 'timeout' else 'other' end)
when r.status='cancelled' then 'cancelled' end"""
SELECT = f"""select r.id,r.agent,r.kind,r.status,r.created_at,r.started_at,r.finished_at,r.duration_ms,r.provider,r.model,
r.is_mock,r.usage,r.error->>'code' error_code,r.parent_run_id,r.revision_id,v.number revision_number,
{FAILURE} failure_kind,l.id label_id,l.failure label_failure,l.note label_note,
coalesce(j.lease_until>clock_timestamp(),false) alive
from core.runs r left join architect.revisions v on v.id=r.revision_id
left join architect.labels l on l.run_id=r.id left join core.jobs j on j.run_id=r.id"""


def analyse(
    spans: list[m.ArchitectSpan], wall: int | None, failure: str | None
) -> s.Row:
    if not spans:
        # Nothing was measured, so nothing is said about the parts of the time.
        return {
            "spans": [],
            "wall_ms": wall,
            "by_kind": trace.by_kind([], None),
            "critical_path": [],
            "overlaps": False,
            "missing": ["spans"],
            "repeated": [],
            "failure": failure,
        }
    shown = trace.with_gaps(spans, wall)
    unknown = trace.by_kind(spans, wall)["unknown"]
    missing = []
    if unknown:
        missing.append(f"{unknown} ms between the steps")
    if any(x.state == "lost" for x in spans):
        missing.append("The end of a step, because the worker stopped")
    return {
        "spans": shown,
        "wall_ms": wall,
        "by_kind": trace.by_kind(spans, wall),
        "critical_path": trace.critical_path(spans, wall),
        "overlaps": trace.overlaps(spans),
        "missing": missing,
        "repeated": trace.repeated(spans),
        "failure": failure,
    }


def _ms(run: s.Row, at: datetime) -> int:
    return max(0, round((at - run["created_at"]).total_seconds() * 1000))


def _spans(run: s.Row, found: list[s.Row], wall: int | None) -> list[m.ArchitectSpan]:
    result = []
    for x in found:
        start, end = _ms(run, x["started_at"]), None
        if x["ended_at"]:
            end = _ms(run, x["ended_at"])
        if wall is not None:
            start, end = min(start, wall), None if end is None else min(end, wall)
        open_ = x["state"] == "running" and x["kind"] != "queue"
        result.append(
            m.ArchitectSpan(
                id=str(x["id"]),
                label=x["label"],
                kind=x["kind"],
                start_ms=start,
                end_ms=end,
                state="lost" if open_ and not run["alive"] else x["state"],
            )
        )
    return result


async def full(db, found: list[s.Row]) -> list[s.Row]:
    steps: dict[UUID, list[s.Row]] = {r["id"]: [] for r in found}
    for x in await rows(
        db,
        "select * from architect.spans where run_id=any(cast(:ids as uuid[])) order by started_at,id",
        ids=list(steps),
    ):
        steps[x["run_id"]].append(x)
    result = []
    for r in found:
        wall = _ms(r, r["finished_at"]) if r["finished_at"] else None
        label = r["label_id"] and {
            "id": r["label_id"],
            "run_id": r["id"],
            "failure": r["label_failure"],
            "note": r["label_note"],
        }
        result.append(
            {
                "run": {k: r[k] for k in m.ArchitectRun.model_fields if k != "label"}
                | {"label": paths.label_of(r["kind"])},
                "revision_id": r["revision_id"],
                "revision_number": r["revision_number"],
                "label": label,
                **analyse(_spans(r, steps[r["id"]], wall), wall, r["failure_kind"]),
            }
        )
    return result


async def read(db, run_id: UUID) -> s.Row:
    return (await full(db, [await one(db, SELECT + " where r.id=:i", i=run_id)]))[0]


@router.get("/traces", response_model=ListPage[m.ArchitectTraceRow])
async def traces(
    db: DB,
    page: Page,
    agent: Slug | None = None,
    status: str | None = None,
    failure: m.Failure | None = None,
    since: Annotated[datetime | None, Query(alias="from")] = None,
    until: Annotated[datetime | None, Query(alias="to")] = None,
):
    found = await page.query(
        db,
        f"""{SELECT} where r.agent=coalesce(:a,r.agent) and r.status=coalesce(:s,r.status)
    and (cast(:f as text) is null or {FAILURE}=:f)
    and r.created_at>=coalesce(cast(:since as timestamptz),r.created_at)
    and r.created_at<=coalesce(cast(:until as timestamptz),r.created_at) order by r.created_at desc,r.id""",
        a=agent,
        s=status,
        f=failure,
        since=since,
        until=until,
    )
    found["items"] = [
        t | {"spans": sum(x.kind != "unknown" for x in t["spans"])}
        for t in await full(db, found["items"])
    ]
    return found


@router.get("/traces/{run_id}", response_model=m.ArchitectTrace)
async def one_trace(run_id: UUID, db: DB):
    return await read(db, run_id)


@router.post("/traces/{run_id}/what-if", response_model=m.ArchitectWhatIf)
async def what_if(run_id: UUID, body: m.ArchitectRemove, db: DB):
    t = await read(db, run_id)
    if t["wall_ms"] is None or not t["spans"]:
        conflict("This run was not measured to its end", "not_measured")
    known = {x.id for x in t["spans"] if x.kind != "unknown"}
    if set(body.remove) - known:
        s.refuse(422, "validation_error", "Choose steps of this run")
    return trace.what_if(t["spans"], t["wall_ms"], body.remove)


@router.get("/labels", response_model=ListPage[m.ArchitectLabel])
async def labels(db: DB, page: Page):
    return await page.query(
        db,
        "select id,run_id,failure,note from architect.labels order by created_at desc,id",
    )


@router.post("/labels", response_model=m.ArchitectLabel)
async def label(body: m.ArchitectLabelInput, db: DB):
    """The owner's view, beside the computed one. A run has one label."""
    await one(db, "select id from core.runs where id=:i", i=body.run_id)
    row = await one(
        db,
        """insert into architect.labels(run_id,failure,note) values(:r,:f,:n)
    on conflict(run_id) do update set failure=excluded.failure,note=excluded.note returning id,run_id,failure,note""",
        r=body.run_id,
        f=body.failure,
        n=body.note,
    )
    await s.log(db, "labelled", "run", body.run_id)
    return row


@router.delete("/labels/{id}", status_code=204)
async def delete_label(id: UUID, db: DB):
    row = await one(
        db, "delete from architect.labels where id=:i returning run_id", i=id
    )
    await s.log(db, "unlabelled", "run", row["run_id"])
    return Response(status_code=204)


async def recent(db, limit: int = 15) -> list[s.Row]:
    """The newest runs that did not go well, for the chat."""
    found = await rows(
        db,
        f"{SELECT} where {FAILURE} is not null and r.created_at<=:now order by r.created_at desc,r.id limit :n",
        now=now(),
        n=limit,
    )
    return await full(db, found)
