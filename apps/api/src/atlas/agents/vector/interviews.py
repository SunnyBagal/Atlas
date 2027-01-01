"""Interview practice from a built-in question bank. Feedback follows an answer."""

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, field_validator

from atlas.core.assist import JSON_ONLY, ask, choose_profile
from atlas.core.auth import Once
from atlas.core.db import DB, Page, conflict, encode, engine, execute, one, rows
from atlas.core.jobs import audit, enqueue
from atlas.core.models import Input, ListPage, Run

from .bank import RUBRIC_VERSION, choose
from .store import load_requirements, load_skills
from .terms import canonical, find

router = APIRouter()


class InterviewInput(Input):
    job_id: UUID | None = None
    skill_id: UUID | None = None
    count: int = Field(5, ge=1, le=10)


class Criterion(BaseModel):
    name: str
    met: bool | None
    note: str


class InterviewFeedback(BaseModel):
    criteria: list[Criterion]
    explanation: str
    exercise_hint: str
    graded_by: Literal["model", "self"]


class InterviewQuestion(BaseModel):
    id: UUID
    prompt: str
    kind: Literal["concept", "design", "behavioral"]
    answer: str | None
    feedback: InterviewFeedback | None


class Interview(BaseModel):
    id: UUID
    created_at: datetime
    job_id: UUID | None
    skill_id: UUID | None
    status: Literal["generating", "ready", "failed"]
    rubric_version: int
    questions: list[InterviewQuestion]


class InterviewRun(BaseModel):
    interview: Interview
    run: Run | None


INTERVIEW = (
    "select id,created_at,job_id,skill_id,rubric_version from career.interviews i"
)


async def load(db, items):
    by_id: dict[Any, dict] = {
        i["id"]: i | {"questions": [], "status": "ready"} for i in items
    }
    # The newest run per question counts, also after a retry.
    for q in await rows(
        db,
        """select q.interview_id,q.id,q.prompt,q.kind,q.answer,q.feedback,q.run_id is not null and q.feedback is null waiting,
    (select r.status from core.jobs j join core.runs r on r.id=j.run_id where q.run_id is not null and r.kind='career_interview'
      and j.payload->>'question_id'=cast(q.id as text) order by r.created_at desc limit 1) run_status
    from career.interview_questions q where interview_id=any(:ids) order by q.position""",
        ids=list(by_id),
    ):
        item = by_id[q.pop("interview_id")]
        waiting, status = q.pop("waiting"), q.pop("run_status")
        if waiting and status in ("failed", "cancelled"):
            item["status"] = "failed"
        elif waiting and item["status"] == "ready":
            item["status"] = "generating"
        item["questions"].append(q)
    return list(by_id.values())


async def get(db, id):
    return (await load(db, [await one(db, INTERVIEW + " where id=:i", i=id)]))[0]


@router.get("/interviews", response_model=ListPage[Interview])
async def interviews(db: DB, page: Page):
    result = await page.query(db, INTERVIEW + " order by created_at desc,id")
    result["items"] = await load(db, result["items"])
    return result


@router.get("/interviews/{id}", response_model=Interview)
async def interview(id: UUID, db: DB):
    return await get(db, id)


@router.post("/interviews", status_code=202, response_model=InterviewRun)
async def create(body: InterviewInput, db: DB, once: Once):
    """Questions name skills only. No sentence of a listing is copied into them."""
    if once.cached:
        return once.cached
    topics: list[str] = []
    subject = "general practice"
    if body.skill_id:
        skill = await one(
            db, "select name from career.skills where id=:i", i=body.skill_id
        )
        topics.append(canonical(skill["name"]))
        subject = skill["name"]
    if body.job_id:
        job = await one(db, "select title from career.jobs where id=:i", i=body.job_id)
        names = [s["name"] for s in await load_skills(db)]
        items = (await load_requirements(db, [body.job_id]))[body.job_id]
        items.sort(key=lambda r: r["kind"] != "required")
        found = find("\n".join([*(r["text"] for r in items), job["title"]]), names)
        topics += [t for t in found if t not in topics]
        subject = job["title"]
    row = await one(
        db,
        "insert into career.interviews(job_id,skill_id,rubric_version) values(:j,:s,:v) returning id",
        j=body.job_id,
        s=body.skill_id,
        v=RUBRIC_VERSION,
    )
    for position, q in enumerate(choose(topics, body.count), 1):
        await execute(
            db,
            """insert into career.interview_questions(interview_id,position,prompt,kind,criteria,explanation,exercise_hint)
        values(:i,:p,:q,:k,:c,:e,:h)""",
            i=row["id"],
            p=position,
            q=q.prompt,
            k=q.kind,
            c=list(q.criteria),
            e=q.explanation,
            h=q.exercise_hint,
        )
    await audit(
        db,
        "created",
        "interview",
        row["id"],
        f'Interview practice for "{subject}" ready',
    )
    return await once.save({"interview": await get(db, row["id"]), "run": None})


class AnswerInput(Input):
    question_id: UUID
    text: str = Field(min_length=1, max_length=20000)

    @field_validator("text")
    @classmethod
    def not_blank(cls, value):
        if not value.strip():
            raise ValueError("The answer is empty")
        return value


def feedback(q, criteria, by):
    return {
        "criteria": criteria,
        "explanation": q["explanation"],
        "exercise_hint": q["exercise_hint"],
        "graded_by": by,
    }


@router.post("/interviews/{id}/answers", status_code=202, response_model=InterviewRun)
async def answer(id: UUID, body: AnswerInput, db: DB, once: Once):
    if once.cached:
        return once.cached
    q = await one(
        db,
        "select * from career.interview_questions where id=:q and interview_id=:i for update",
        q=body.question_id,
        i=id,
    )
    if q["answer"] is not None:
        conflict("This question is answered. Start a new practice to try again.")
    profile = await choose_profile(db, "vector")
    run, result = None, None
    if profile["provider"] == "mock":
        # Without a model nobody pretends to grade: the owner gets the rubric.
        result = feedback(
            q,
            [
                {"name": c, "met": None, "note": "Check your answer against this."}
                for c in q["criteria"]
            ],
            "self",
        )
    else:
        run = await enqueue(
            db,
            "vector",
            "career_interview",
            "Interview feedback",
            {"question_id": q["id"], "profile": profile},
            profile=profile,
        )
    await execute(
        db,
        "update career.interview_questions set answer=:a,feedback=:f,run_id=:r where id=:q",
        a=body.text,
        f=encode(result) if result else None,
        r=run["id"] if run else None,
        q=q["id"],
    )
    await audit(db, "answered", "interview", id, "Interview question answered")
    return await once.save({"interview": await get(db, id), "run": run})


def grades(reply: dict, criteria: list[str]) -> list[dict]:
    """One yes, no or unsure per rubric line, in the rubric's own order and words."""
    items = reply["criteria"]
    if not isinstance(items, list) or len(items) != len(criteria):
        raise ValueError("Grade every criterion")
    result = []
    for name, item in zip(criteria, items, strict=True):
        met, note = item["met"], item.get("note") or ""
        if met not in (True, False, None) or not isinstance(note, str):
            raise ValueError("Invalid grade")
        result.append(
            {
                "name": name,
                "met": None if met is None else bool(met),
                "note": note[:500],
            }
        )
    return result


GRADE = 'Grade a practice interview answer against a rubric. Judge only what the answer says. Answer {"criteria":[{"met":true, false or null when unclear,"note":"one short sentence"}]} with one item per rubric line, in the same order.'


async def perform(job):
    id = UUID(job["payload"]["question_id"])
    async with engine.connect() as db:
        q = await one(db, "select * from career.interview_questions where id=:i", i=id)
    if q["feedback"] is None:
        if q["answer"] is None:
            raise HTTPException(409, "Nothing to grade")
        result = await ask(
            job,
            "vector",
            GRADE + JSON_ONLY,
            {
                "question": q["prompt"],
                "rubric": q["criteria"],
                "untrusted": {"answer": q["answer"]},
            },
            lambda reply: grades(reply, q["criteria"]),
        )

    async def commit(db):
        if q["feedback"] is None:
            await execute(
                db,
                "update career.interview_questions set feedback=:f where id=:i and feedback is null",
                f=encode(feedback(q, result, "model")),
                i=id,
            )
        return {
            "summary": "Feedback is ready.",
            "uncertainties": ["A model graded this. Check it against the rubric."],
        }

    return commit
