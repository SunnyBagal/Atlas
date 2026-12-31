from datetime import datetime, timedelta
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from atlas.core.auth import Once, digest
from atlas.core.db import DB, Page, conflict, encode, engine, execute, first, one
from atlas.core.jobs import cancel, enqueue, get_run
from atlas.core.models import Artifact, Handoff, Input, ListPage, Transfer
from atlas.core.records import artifact, get_artifact, transfer

from . import study
from .curriculum import active
from .sandbox import run_code

router = APIRouter(prefix="/learn")
router.include_router(study.router)


async def current(db, id):
    version = study.find((await active(db))["versions"], id)
    return await one(
        db,
        "select id,version,content from learn.exercise_versions where id=:v",
        v=version,
    )


async def cycle(db, id, reset=False):
    await execute(db, "select pg_advisory_xact_lock(hashtext(:s))", s=str(id))
    row = await first(
        db,
        "select * from learn.cycles where exercise_id=:i order by created_at desc limit 1",
        i=id,
    )
    if not row or reset:
        row = await one(
            db, "insert into learn.cycles(exercise_id) values(:i) returning *", i=id
        )
    last = (
        await one(
            db, "select max(solution_at) t from learn.cycles where exercise_id=:i", i=id
        )
    )["t"]
    until = last + timedelta(days=1) if last else None
    row["assisted"] = bool(
        row["hints"] or row["solution_at"] or (until and row["created_at"] < until)
    )
    row["independent_eligible_at"] = until
    return row


class Cycle(BaseModel):
    id: UUID
    started_at: datetime
    assisted: bool
    independent_eligible_at: datetime | None


class RevealedHint(BaseModel):
    level: int
    body_md: str


class Solution(BaseModel):
    code: str | None
    explanation_md: str


class TestSpec(BaseModel):
    name: str
    description: str
    hidden: bool


class TestResult(BaseModel):
    name: str
    status: Literal["passed", "failed", "error", "not_run"]
    message: str | None
    hidden: bool
    duration_ms: int | None


class Exercise(BaseModel):
    id: UUID
    slug: str
    version: int
    lesson_id: UUID
    skill_id: UUID
    title: str
    kind: Literal["written", "code"]
    prompt_md: str
    starter_code: str | None
    tests: list[TestSpec]
    hint_count: int
    hints_revealed: list[RevealedHint]
    solution_revealed: bool
    cycle: Cycle


@router.get("/exercises/{id}", response_model=Exercise)
async def exercise(id: UUID, db: DB):
    v = await current(db, id)
    e = v["content"]
    c = await cycle(db, id)
    return study.select(
        e, "id slug lesson_id skill_id title kind prompt_md starter_code tests"
    ) | {
        "version": v["version"],
        "hint_count": len(e["hints"]),
        "hints_revealed": [
            {"level": i, "body_md": e["hints"][i - 1]}
            for i in c["hints"]
            if i <= len(e["hints"])
        ],
        "solution_revealed": bool(c["solution_at"]),
        "cycle": {
            "id": c["id"],
            "started_at": c["created_at"],
            "assisted": c["assisted"],
            "independent_eligible_at": c["independent_eligible_at"],
        },
    }


@router.post("/exercises/{id}/reset", response_model=Exercise)
async def reset(id: UUID, db: DB):
    await cycle(db, id, True)
    return await exercise(id, db)


class Hint(Input):
    level: int = Field(ge=1)


@router.post("/exercises/{id}/hints", response_model=RevealedHint)
async def hints(id: UUID, body: Hint, db: DB):
    e = (await current(db, id))["content"]
    c = await cycle(db, id)
    if body.level > len(e["hints"]):
        raise HTTPException(422, "Unknown hint")
    if body.level not in c["hints"]:
        await execute(
            db,
            "update learn.cycles set hints=array_append(hints,:n) where id=:i",
            n=body.level,
            i=c["id"],
        )
    return {"level": body.level, "body_md": e["hints"][body.level - 1]}


class Confirm(Input):
    confirm: Literal[True]


@router.post("/exercises/{id}/solution", response_model=Solution)
async def solution(id: UUID, body: Confirm, db: DB):
    e = (await current(db, id))["content"]
    c = await cycle(db, id)
    await execute(
        db, "update learn.cycles set solution_at=now() where id=:i", i=c["id"]
    )
    return {"code": e["solution"], "explanation_md": e["solution_md"]}


class Submission(Input):
    exercise_id: UUID
    mode: Literal["run", "submit"]
    code: str | None = Field(None, max_length=100000)
    answer: str | None = Field(None, max_length=100000)
    no_ai: bool


class Explanation(BaseModel):
    text: str
    status: Literal["pending", "graded", "unverified"]
    rubric: list[dict]
    graded_by: str | None


class Attempt(BaseModel):
    id: UUID
    exercise_id: UUID
    exercise_version: int
    mode: str
    status: str
    stdout: str = ""
    stderr: str = ""
    tests: list[TestResult] = []
    duration_ms: int | None = None
    environment: dict | None = None
    assisted: bool
    hints_used: int
    solution_viewed: bool
    code: str
    code_hash: str
    explanation: Explanation | None
    created_at: datetime
    run_id: UUID


ATT = """select a.id,a.exercise_id,e.version exercise_version,a.mode,a.status,a.output,a.assisted,a.hints_used,a.solution_viewed,a.code,a.code_hash,a.explanation,a.created_at,a.run_id
    from learn.attempts a join learn.exercise_versions e on a.version_id=e.id"""


def public(r):
    output = r.pop("output")
    return r | output


@router.get("/attempts", response_model=ListPage[Attempt])
async def attempts(db: DB, page: Page, exercise_id: UUID | None = None):
    result = await page.query(
        db,
        ATT
        + " where a.exercise_id=coalesce(:e,a.exercise_id) order by a.created_at desc",
        e=exercise_id,
    )
    result["items"] = [public(r) for r in result["items"]]
    return result


@router.get("/attempts/{id}", response_model=Attempt)
async def attempt(id: UUID, db: DB):
    return public(await one(db, ATT + " where a.id=:id", id=id))


async def submit(db, body, parent=None):
    v = await current(db, body.exercise_id)
    e = v["content"]
    code = body.code if e["kind"] == "code" else body.answer
    if not code:
        raise HTTPException(422, "Missing submission")
    c = await cycle(db, body.exercise_id)
    run = await enqueue(
        db,
        "forge",
        "attempt",
        e["title"],
        {},
        timeout=e["timeout_s"] + 15,
        parent=parent,
    )
    r = await one(
        db,
        """insert into learn.attempts(exercise_id,version_id,cycle_id,mode,code,code_hash,assisted,hints_used,solution_viewed,run_id)
    values(:e,:v,:c,:mode,:code,:h,:a,:n,:s,:r) returning id""",
        e=body.exercise_id,
        v=v["id"],
        c=c["id"],
        mode=body.mode,
        code=code,
        h=digest(code),
        a=c["assisted"] or not body.no_ai,
        n=len(c["hints"]),
        s=bool(c["solution_at"]),
        r=run["id"],
    )
    return await attempt(r["id"], db)


@router.post("/attempts", status_code=202, response_model=Attempt)
async def create_attempt(body: Submission, db: DB, once: Once):
    return once.cached or await once.save(await submit(db, body))


async def retry_attempt(db, id):
    old = await one(db, "select * from learn.attempts where run_id=:id", id=id)
    a = await submit(
        db,
        Submission(
            exercise_id=old["exercise_id"],
            mode=old["mode"],
            code=old["code"],
            answer=old["code"],
            no_ai=not old["assisted"],
        ),
        id,
    )
    return await get_run(a["run_id"], db)


@router.post("/attempts/{id}/cancel", response_model=Attempt)
async def cancel_attempt(id: UUID, db: DB):
    await cancel((await attempt(id, db))["run_id"], db)
    return await attempt(id, db)


async def perform(job):
    async with engine.connect() as db:
        a = await one(
            db,
            "select a.*,e.content,e.skill_id from learn.attempts a join learn.exercise_versions e on a.version_id=e.id where a.run_id=:r",
            r=job["run_id"],
        )
    e = a["content"]
    output = (
        await run_code(e, a["code"], a["mode"])
        if e["kind"] == "code"
        else {"status": "unverified", "stderr": "Written work requires rubric review."}
    )
    status = output.pop("status")

    async def commit(db):
        await execute(
            db,
            "update learn.attempts set output=:o,status=:s where id=:i",
            i=a["id"],
            o=encode(output),
            s=status,
        )
        await study.record(db, a, status)
        return {"summary": e["title"] + " · " + status}

    return commit


class Manual(Input):
    output: str = Field(max_length=65536)


@router.post("/attempts/{id}/manual-result", response_model=Attempt)
async def manual(id: UUID, body: Manual, db: DB):
    if not await first(
        db,
        "update learn.attempts set output=output||jsonb_build_object('stdout',cast(:o as text)) where id=:i and status='unverified' returning id",
        i=id,
        o=body.output,
    ):
        conflict()
    return await attempt(id, db)


class Explain(Input):
    text: str = Field(min_length=1, max_length=20000)


@router.post("/attempts/{id}/explanation", status_code=202, response_model=Explanation)
async def explain(id: UUID, body: Explain, db: DB):
    e = await one(
        db,
        "select e.content from learn.attempts a join learn.exercise_versions e on e.id=a.version_id where a.id=:i",
        i=id,
    )
    result = {
        "text": body.text,
        "status": "unverified",
        "rubric": [
            {"criterion": c, "met": None, "note": "Requires assessment"}
            for c in e["content"]["rubric"]
        ],
        "graded_by": None,
    }
    await execute(
        db,
        "update learn.attempts set explanation=:e where id=:i",
        e=encode(result),
        i=id,
    )
    return result


class Save(Input):
    attempt_id: UUID
    title: str
    note: str = ""


@router.post("/artifacts", response_model=Artifact)
async def save(body: Save, db: DB):
    a = await attempt(body.attempt_id, db)
    if a["status"] in ("queued", "running"):
        conflict()
    content = f"# {body.title}\n\n{body.note}\n\nEvidence: self-run, not proctored.\n\nAttempt {a['id']} · version {a['exercise_version']} · {a['status']} · {'assisted' if a['assisted'] else 'unaided'}\n\n{a['code']}"
    return await artifact(db, "forge", "learning", body.title, content, a["run_id"])


class Share(Input):
    to: Literal["vector", "signal"]
    note: str = ""


@router.post("/artifacts/{id}/share", response_model=Handoff)
async def share(id: UUID, body: Share, db: DB, once: Once):
    item = await get_artifact(id, db)
    if item["agent"] != "forge":
        raise HTTPException(403, "Not a learning artifact")
    return await transfer(
        db,
        Transfer(
            to=body.to,
            intent="Share learning evidence",
            artifact_ids=[id],
            note=body.note,
            expected_output="Review evidence",
        ),
        once,
    )
