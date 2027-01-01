import asyncio
import time
from datetime import timedelta
from uuid import UUID

from fastapi import APIRouter, Header
from fastapi.responses import StreamingResponse

from atlas.core.db import (
    DB,
    Page,
    conflict,
    encode,
    engine,
    execute,
    first,
    now,
    one,
    rows,
)
from atlas.core.models import ListPage, Run, RunResult

router = APIRouter()
TERMINAL = ("succeeded", "failed", "cancelled")
RUN = "id,agent,kind,title,status,created_at,started_at,finished_at,duration_ms,provider,model,is_mock,prompt_version,usage,error,parent_run_id,result,revision_id,failure"


async def audit(db, action, kind, id, summary, actor="owner"):
    await execute(
        db,
        "insert into core.activity(action,entity_kind,entity_id,summary,actor) values(:action,:kind,:id,:summary,:actor)",
        action=action,
        kind=kind,
        id=id,
        summary=summary,
        actor=actor,
    )


async def event(db, id, kind, **data):
    await one(db, "select id from core.runs where id=:id for update", id=id)
    await execute(
        db,
        "insert into core.run_events(run_id,seq,kind,data) select :id,coalesce(max(seq),0)+1,:kind,:data from core.run_events where run_id=:id",
        id=id,
        kind=kind,
        data=encode(dict(at=now().isoformat(), **data)),
    )


# Steps of a run, for LOOM. Labels are fixed words or names from the code, never
# text of the owner, a model or a provider.
WAITING, SAVING = "Waiting in the queue", "Save the result"


def moment(job):
    """Now, by the database clock at the claim and a clock that is never set back."""
    at, mark = job["clock"]
    return at + timedelta(seconds=time.monotonic() - mark)


async def _span(db, run_id, attempt, kind, label, start, end, state):
    return (
        await one(
            db,
            """insert into architect.spans(run_id,attempt,kind,label,started_at,ended_at,state)
    values(:r,:n,:k,:l,:s,:e,:state) returning id""",
            r=run_id,
            n=attempt,
            k=kind,
            l=label,
            s=start,
            e=end and max(start, end),
            state=state,
        )
    )["id"]


async def flush_spans(db, job):
    """Writes the steps that ended since the last transaction."""
    ended = job["spans"]
    while ended:
        await _span(db, job["run_id"], job["attempts"], *ended[0])
        ended.pop(0)


async def open_span(db, job, kind, label):
    """A step that may take long. It is visible before it ends. The caller holds the lease."""
    await flush_spans(db, job)
    return await _span(
        db, job["run_id"], job["attempts"], kind, label, moment(job), None, "running"
    )


async def open_model_span(db, job, label):
    """One preparation interval per lease. Share its endpoint with the first call."""
    await flush_spans(db, job)
    at = moment(job)
    if not job.get("prepared"):
        await _span(
            db,
            job["run_id"],
            job["attempts"],
            "local",
            "Prepare the question",
            job["clock"][0],
            at,
            "done",
        )
        job["prepared"] = True
    return await _span(
        db, job["run_id"], job["attempts"], "model", label, at, None, "running"
    )


async def close_span(db, job, id, state="done"):
    await execute(
        db,
        "update architect.spans set ended_at=greatest(started_at,:e),state=:s where id=:i and state='running'",
        i=id,
        e=moment(job),
        s=state,
    )
    await flush_spans(db, job)


def note_span(job, kind, label, start, state="done"):
    """A short step that has ended. It is written with the next transaction."""
    job["spans"].append((kind, label, start, moment(job), state))


async def stop_spans(db, run_id, state):
    await execute(
        db,
        """update architect.spans set state=:s,
    ended_at=case when :s='lost' then null else greatest(started_at,clock_timestamp()) end
    where run_id=:r and state='running'""",
        r=run_id,
        s=state,
    )


async def requeue_span(db, job):
    await stop_spans(db, job["run_id"], "failed")
    await flush_spans(db, job)
    await open_span(db, job, "queue", WAITING)


def blame(exc, failure):
    """Notes what went wrong where it is known. The first note stays."""
    if not hasattr(exc, "atlas_failure"):
        exc.atlas_failure = failure


def failure_of(exc):
    """The note nearest to the error that ended the run."""
    seen = set()
    while exc is not None and id(exc) not in seen:
        if hasattr(exc, "atlas_failure"):
            return exc.atlas_failure
        if isinstance(exc, TimeoutError):
            return "timeout"
        seen.add(id(exc))
        exc = exc.__cause__ or exc.__context__
    return "other"


def sentence(run, status):
    return f'{run["agent"].upper()} {run["kind"]} "{run["title"]}" {status}'


async def enqueue(
    db, agent, kind, title, payload, timeout=None, parent=None, profile=None
):
    """Without a timeout the job gets the one of the revision that it uses."""
    from atlas.core.settings import setup

    p = profile or {}
    # The profile and the rest of the setup must come from one revision.
    # A retry names its old run. It uses what is active now, never a withdrawn setup.
    used = await setup(db, agent, None if parent else p.get("revision_id"))
    run = await one(
        db,
        f"""insert into core.runs(agent,kind,title,prompt_version,revision_id,provider,model,is_mock,parent_run_id)
    values(:a,:k,:t,:v,:revision,:p,:m,:mock,:parent) returning {RUN}""",
        v=used["prompt_version"],
        revision=used["revision_id"],
        a=agent,
        k=kind,
        t=title,
        p=p.get("provider"),
        m=p.get("model"),
        mock=p.get("provider") == "mock",
        parent=parent,
    )
    await execute(
        db,
        "insert into core.jobs(run_id,payload,timeout_s) values(:id,:data,:t)",
        id=run["id"],
        data=encode(payload),
        t=used["manifest"]["budget"]["timeout_s"] if timeout is None else timeout,
    )
    await event(db, run["id"], "status", status="queued")
    await audit(db, "queued", "run", run["id"], sentence(run, "queued"))
    return run


async def finish(db, id, status, result=None, error=None, failure=None):
    if result:
        result = RunResult.model_validate(result).model_dump(mode="json")
        await event(db, id, "result", **result)
    if error:
        await event(db, id, "error", **error)
    await execute(
        db,
        """update core.runs set status=:s,finished_at=clock_timestamp(),
    duration_ms=extract(epoch from (clock_timestamp()-coalesce(started_at,created_at)))*1000,
    error=:e,result=:r,failure=:f where id=:id""",
        s=status,
        f={"cancelled": "cancelled", "failed": failure or "other"}.get(status),
        e=encode(error) if error else None,
        r=encode(result) if result else None,
        id=id,
    )
    await stop_spans(db, id, "cancelled" if status == "cancelled" else "failed")
    # A run that never started has only waited.
    await execute(
        db,
        """insert into architect.spans(run_id,attempt,kind,label,started_at,ended_at,state)
    select id,0,'queue',:l,created_at,greatest(created_at,finished_at),'cancelled' from core.runs where id=:id and started_at is null""",
        id=id,
        l=WAITING,
    )
    await execute(
        db,
        "update core.jobs set done=true,lease_id=null,lease_until=null where run_id=:id",
        id=id,
    )
    if status != "succeeded":
        await execute(
            db,
            "update learn.attempts set status=:s where run_id=:id",
            id=id,
            s="cancelled" if status == "cancelled" else "error",
        )
    run = await one(db, "select agent,kind,title from core.runs where id=:id", id=id)
    await audit(db, status, "run", id, sentence(run, status), "worker")
    await event(db, id, "status", status=status)


async def claim(db):
    job = await first(
        db,
        """select j.*,r.kind,r.agent,r.prompt_version from core.jobs j join core.runs r on r.id=j.run_id
        where not done and available_at<=now() and (lease_until is null or lease_until<now())
        order by j.created_at limit 1 for update of j,r skip locked""",
    )
    if not job:
        return None
    id = job["run_id"]
    # Another worker had this job and died. Nobody knows when its step ended.
    died = job["lease_until"]
    if died:
        await execute(
            db,
            "update architect.spans set state='lost' where run_id=:id and state='running'",
            id=id,
        )
    if job["attempts"] >= 3:
        await finish(
            db,
            id,
            "failed",
            error={"code": "retry_limit", "message": "Worker lease expired"},
        )
        return None
    job.update(
        await one(
            db,
            "update core.jobs set attempts=attempts+1,lease_id=gen_random_uuid(),lease_until=now()+interval '15 seconds' where run_id=:id returning lease_id,attempts,clock_timestamp() at",
            id=id,
        )
    )
    at = job.pop("at")
    job |= {"clock": (at, time.monotonic()), "spans": []}
    waited = await first(
        db,
        "update architect.spans set state='done',ended_at=greatest(started_at,:at) where run_id=:id and kind='queue' and state='running' returning id",
        id=id,
        at=at,
    )
    if not waited:
        since = min(at, died or job["created_at"])
        await _span(db, id, job["attempts"], "queue", WAITING, since, at, "done")
    await execute(
        db,
        "update core.runs set status='running',started_at=coalesce(started_at,now()) where id=:id",
        id=id,
    )
    await execute(
        db, "update learn.attempts set status='running' where run_id=:id", id=id
    )
    await event(db, id, "status", status="running")
    await event(db, id, "step", label=job["kind"], state="started")
    return job


@router.get("/runs", response_model=ListPage[Run])
async def runs(db: DB, page: Page, agent: str | None = None, status: str | None = None):
    return await page.query(
        db,
        f"select {RUN} from core.runs where agent=coalesce(:a,agent) and status=coalesce(:s,status) order by created_at desc",
        a=agent,
        s=status,
    )


@router.get("/runs/{id}", response_model=Run)
async def get_run(id: UUID, db: DB):
    return await one(db, f"select {RUN} from core.runs where id=:id", id=id)


@router.post("/runs/{id}/cancel", response_model=Run)
async def cancel(id: UUID, db: DB):
    job = await one(db, "select done from core.jobs where run_id=:id for update", id=id)
    if not job["done"]:
        await execute(
            db, "update core.runs set cancel_requested=true where id=:id", id=id
        )
        await finish(db, id, "cancelled")
    return await get_run(id, db)


@router.post("/runs/{id}/retry", response_model=Run)
async def retry(id: UUID, db: DB):
    old = await get_run(id, db)
    if old["status"] not in TERMINAL:
        conflict()
    j = await one(db, "select payload,timeout_s from core.jobs where run_id=:id", id=id)
    payload = j["payload"]
    if old["kind"] == "attempt":
        from atlas.agents.forge.router import retry_attempt

        return await retry_attempt(db, id)
    if old["kind"] == "replay":
        from atlas.agents.lens.router import retry_eval

        return await retry_eval(db, id)
    from atlas.core.settings import pinned

    # A new run uses the setup that is active now, but the model of the old run.
    before = (await pinned(db, id))["manifest"]["budget"]["timeout_s"]
    if "profile" in payload:
        payload["profile"].pop("revision_id", None)
    timeout = None if j["timeout_s"] == before else j["timeout_s"]
    from atlas.agents.plugin import plugins

    owner = plugins().get(old["agent"])
    if owner and old["kind"] in owner.retries:
        return await owner.retries[old["kind"]](db, old, payload, timeout)
    run = await enqueue(
        db, old["agent"], old["kind"], old["title"], payload, timeout, id, old
    )
    await execute(
        db,
        "insert into core.messages(session_id,role,content,run_id) select session_id,role,content,:new from core.messages where run_id=:old and role='user'",
        old=id,
        new=run["id"],
    )
    return run


@router.get(
    "/runs/{id}/events",
    response_class=StreamingResponse,
    responses={200: {"content": {"text/event-stream": {"schema": {"type": "string"}}}}},
)
async def events(id: UUID, db: DB, last_event_id: int = Header(0, ge=0)):
    await get_run(id, db)

    async def follow(seq):
        while True:
            async with engine.connect() as conn:
                status = (await get_run(id, conn))["status"]
                batch = await rows(
                    conn,
                    "select seq,kind,data from core.run_events where run_id=:id and seq>:s order by seq",
                    id=id,
                    s=seq,
                )
            for item in batch:
                seq = item["seq"]
                yield f"id: {seq}\nevent: {item['kind']}\ndata: {encode(dict(seq=seq, **item['data']))}\n\n"
            if status in TERMINAL:
                return
            await asyncio.sleep(0.25)

    return StreamingResponse(
        follow(last_event_id),
        media_type="text/event-stream",
        headers={"X-Accel-Buffering": "no"},
    )
