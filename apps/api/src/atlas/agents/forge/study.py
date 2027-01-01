from datetime import datetime, timedelta
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from atlas.core.db import (
    DB,
    Page,
    check,
    conflict,
    encode,
    execute,
    first,
    now,
    one,
    rows,
)
from atlas.core.models import Input, ListPage

from .curriculum import active, key

router = APIRouter()


def find(data, id):
    if str(id) not in data:
        raise HTTPException(404, "Unknown curriculum item")
    return data[str(id)]


def select(row, names):
    return {k: row.get(k) for k in names.split()}


class Skill(BaseModel):
    id: UUID
    slug: str
    track: str
    title: str
    description: str
    position: int
    state: str
    confidence: int | None
    attempts: int
    last_attempt_at: datetime | None
    next_review_at: datetime | None
    lesson_ids: list[UUID]


class Graph(BaseModel):
    skills: list[Skill]
    tracks: list[dict]
    edges: list[dict]


@router.get("/skills", response_model=Graph)
async def skills(db: DB):
    d = await active(db)
    edges: list[dict] = []
    items = []
    stats = await rows(
        db,
        """select s.slug,s.state,s.confidence,count(a.id) attempts,max(a.created_at) last_attempt_at,
    (select min(due_at) from learn.review_items r where r.skill_id=s.id) next_review_at
    from learn.skills s left join learn.exercise_versions e on e.skill_id=s.id left join learn.attempts a on a.version_id=e.id and a.mode='submit' group by s.id""",
    )
    by_slug = {s["slug"]: s for s in stats}
    for slug in d["order"]:
        s = d["skills"][slug]
        items.append(s | by_slug[slug])
        edges.extend(
            {"from": key("skill", p), "to": s["id"]} for p in s["prerequisites"]
        )
    return {"tracks": d["tracks"], "skills": items, "edges": edges}


class Item(Input):
    id: UUID
    skill_id: UUID
    position: int
    status: Literal["next", "in_progress", "done", "later"]
    reason: str
    locked: bool


class Roadmap(Input):
    version: int
    items: list[Item]


def advance(items: list[dict], shown: set[str], preferred: set[str]) -> None:
    """Apply current evidence without moving rows or changing the owner's choices.

    A lock keeps a skill's place in the order, so a locked skill can be next too.
    A skill does not lose a pass, so any other "done" was set by the owner and stays.
    """
    eligible = []
    for item in items:
        if item["reason"] == "Revisit diagnostic":
            item["reason"] = (
                "An earlier answer left this skill uncertain. Try it in an exercise."
            )
        if item["skill_id"] in shown:
            item["status"] = "done"
            item["reason"] = "You passed an exercise in this skill without help."
            continue
        if item["status"] != "done":
            eligible.append(item)
    if not eligible:
        return
    # Prefer a selected next item, then a skill in progress, then the owner's order.
    priority = {"next": 0, "in_progress": 1, "later": 2}
    chosen = min(
        eligible,
        key=lambda i: (
            i["skill_id"] not in preferred,
            priority[i["status"]],
            i["position"],
        ),
    )
    for item in eligible:
        if item is chosen:
            item["status"] = "next"
        elif item["status"] == "next":
            item["status"] = "later"


async def refresh_items(db, items, preferred=None):
    shown = await rows(
        db, "select id from learn.skills where state in ('independent','retained')"
    )
    advance(items, {str(row["id"]) for row in shown}, preferred or set())


@router.get("/roadmap", response_model=Roadmap)
async def roadmap(db: DB):
    road = await first(db, "select version,items from learn.roadmaps")
    if road is None:
        return {"version": 0, "items": []}
    # Also reflects progress made before the roadmap began tracking passes.
    await refresh_items(db, road["items"])
    return road


@router.put("/roadmap", response_model=Roadmap)
async def save_roadmap(body: Roadmap, db: DB):
    old = await one(db, "select version,items from learn.roadmaps for update")
    check(body.version, old["version"])
    if sorted(str(x.skill_id) for x in body.items) != sorted(
        x["skill_id"] for x in old["items"]
    ):
        conflict("Keep all planned skills")
    items = body.model_dump(mode="json")["items"]
    # Changing a single selector leaves the old "next" on the submitted list.
    prior = {i["skill_id"] for i in old["items"] if i["status"] == "next"}
    selected = {i["skill_id"] for i in items if i["status"] == "next"}
    await refresh_items(db, items, selected - prior)
    await execute(
        db,
        "update learn.roadmaps set items=:items,version=version+1",
        items=encode(items),
    )
    return await roadmap(db)


class Option(BaseModel):
    id: str
    text: str


class Question(BaseModel):
    id: UUID
    skill_id: UUID
    kind: Literal["choice", "text"]
    prompt_md: str
    options: list[Option] | None


class Diagnostic(BaseModel):
    completed_at: datetime | None
    questions: list[Question]


class Feedback(BaseModel):
    correct: bool | None
    explanation_md: str


class DiagnosticResult(Feedback):
    question_id: UUID
    skill_id: UUID


class Assessment(BaseModel):
    results: list[DiagnosticResult]
    roadmap: Roadmap


class Progress(BaseModel):
    completed_sections: list[UUID]


class LessonSection(BaseModel):
    id: UUID
    kind: Literal["intuition", "concept", "example", "prediction", "practice", "recap"]
    title: str
    body_md: str
    code: str | None
    options: list[Option] | None


@router.get("/diagnostic", response_model=Diagnostic)
async def diagnostic(db: DB):
    d = await active(db)
    last = await one(db, "select max(created_at) t from learn.diagnostics")
    return {
        "completed_at": last["t"],
        "questions": [
            select(q, "id skill_id kind prompt_md options")
            for q in d["diagnostic"].values()
        ],
    }


class Answer(Input):
    question_id: UUID
    answer: str
    confidence: int = Field(ge=0, le=4)


class Answers(Input):
    answers: list[Answer] = Field(min_length=1)


@router.post("/diagnostic", response_model=Assessment)
async def submit_diagnostic(body: Answers, db: DB):
    d = await active(db)
    results = []
    priority: dict[str, str] = {}
    for r in body.answers:
        q = find(d["diagnostic"], r.question_id)
        correct = None if q.get("answer") is None else str(q["answer"]) == r.answer
        if correct is False:
            priority[q["skill_id"]] = (
                "An answer on this skill was incorrect. Practise it before moving on."
            )
        elif correct is None:
            priority.setdefault(
                q["skill_id"],
                "This answer could not be graded. Try the exercise to check your understanding.",
            )
        elif r.confidence < 2:
            priority.setdefault(
                q["skill_id"],
                "Your answer was right, but you felt unsure. Practise it to build confidence.",
            )
        results.append(
            {
                "question_id": q["id"],
                "skill_id": q["skill_id"],
                "correct": correct,
                "explanation_md": q["explanation_md"],
            }
        )
        await execute(
            db,
            "update learn.skills set confidence=:c where id=:i",
            c=r.confidence,
            i=q["skill_id"],
        )
    await execute(
        db,
        "insert into learn.diagnostics(answers) values(:v)",
        v=body.model_dump_json(),
    )
    taught = [d["skills"][s] for s in d["order"] if d["skills"][s]["lesson_ids"]]
    previous = await first(db, "select items from learn.roadmaps for update")
    by_id = {s["id"]: s for s in taught}
    items = [i for i in previous["items"] if i["skill_id"] in by_id] if previous else []
    planned = {i["skill_id"] for i in items}
    position = max((i["position"] for i in items), default=0)
    for skill in taught:
        if skill["id"] not in planned:
            position += 1
            items.append(
                {
                    "id": key("roadmap", skill["slug"]),
                    "skill_id": skill["id"],
                    "position": position,
                    "locked": False,
                    "status": "later",
                }
            )
    for item in items:
        item["reason"] = priority.get(
            item["skill_id"],
            "Follow the course order so you learn each skill before using it in later lessons.",
        )
    await refresh_items(db, items, set(priority) if not previous else None)
    await execute(
        db,
        "insert into learn.roadmaps(items) values(:v) on conflict(workspace_id) do update set version=learn.roadmaps.version+1,items=excluded.items",
        v=encode(items),
    )
    return {"results": results, "roadmap": await roadmap(db)}


class Lesson(BaseModel):
    id: UUID
    slug: str
    skill_id: UUID
    title: str
    objective: str
    est_minutes: int
    progress: dict[str, list[UUID]]
    sections: list[LessonSection]
    exercise_ids: list[UUID]


async def public_lesson(db, l):
    progress = await rows(
        db,
        "select section_id from learn.progress where lesson_id=:id order by created_at",
        id=l["id"],
    )
    return select(l, "id slug skill_id title objective est_minutes exercise_ids") | {
        "progress": {"completed_sections": [p["section_id"] for p in progress]},
        "sections": [
            select(s, "id kind title body_md code options") for s in l["sections"]
        ],
    }


@router.get("/lessons", response_model=ListPage[Lesson])
async def lessons(db: DB, page: Page):
    d = await active(db)
    return page.page(
        [
            await public_lesson(db, d["lessons"][i])
            for slug in d["order"]
            for i in d["skills"][slug]["lesson_ids"]
        ]
    )


@router.get("/lessons/{id}", response_model=Lesson)
async def lesson(id: UUID, db: DB):
    return await public_lesson(db, find((await active(db))["lessons"], id))


class Section(Input):
    section_id: UUID


class Prediction(Section):
    answer: str = Field(min_length=1)


async def section(db, id, sid, answer=None):
    l = find((await active(db))["lessons"], id)
    s = find({s["id"]: s for s in l["sections"]}, sid)
    if answer is not None and s["kind"] != "prediction":
        conflict()
    await execute(
        db,
        "insert into learn.progress(lesson_id,section_id,answer) values(:l,:s,:a) on conflict(lesson_id,section_id) do update set answer=coalesce(excluded.answer,learn.progress.answer)",
        l=id,
        s=sid,
        a=answer,
    )
    return s


@router.post("/lessons/{id}/progress", response_model=Progress)
async def progress(id: UUID, body: Section, db: DB):
    await section(db, id, body.section_id)
    return (await lesson(id, db))["progress"]


@router.post("/lessons/{id}/predictions", response_model=Feedback)
async def predict(id: UUID, body: Prediction, db: DB):
    s = await section(db, id, body.section_id, body.answer)
    return {
        "correct": None if s.get("answer") is None else body.answer == str(s["answer"]),
        "explanation_md": s.get("explanation_md") or "",
    }


async def record(db, attempt, status):
    if attempt["mode"] != "submit" or status not in (
        "failed",
        "passed",
        "error",
        "timeout",
    ):
        return
    sid = attempt["skill_id"]
    if status == "passed":
        if attempt["assisted"]:
            await execute(
                db,
                "update learn.skills set state='assisted' where id=:s and state='not_assessed'",
                s=sid,
            )
        else:
            await execute(
                db,
                "update learn.skills set state='independent',independent_at=coalesce(independent_at,now()) where id=:s and state<>'retained'",
                s=sid,
            )
            road = await first(db, "select items from learn.roadmaps for update")
            if road:
                items = [dict(item) for item in road["items"]]
                await refresh_items(db, items)
                if items != road["items"]:
                    await execute(
                        db,
                        "update learn.roadmaps set items=:items,version=version+1",
                        items=encode(items),
                    )
    for review in (await active(db))["reviews"].values():
        if review["skill_id"] == str(sid):
            await execute(
                db,
                "insert into learn.review_items(id,skill_id,due_at,interval_days) values(:id,:s,:d,:n) on conflict do nothing",
                id=review["id"],
                s=sid,
                d=now() + timedelta(days=1 if status == "passed" else 0),
                n=1,
            )


class Review(BaseModel):
    id: UUID
    skill_id: UUID
    prompt_md: str
    due_at: datetime
    interval_days: int
    history: list[dict]


@router.get("/reviews", response_model=ListPage[Review])
async def reviews(db: DB, page: Page, due: bool = False):
    pool = (await active(db))["reviews"]
    data = await rows(
        db,
        """select id,skill_id,due_at,interval_days,coalesce((select jsonb_agg(jsonb_build_object('at',created_at,'rating',rating) order by created_at) from learn.review_history h where h.review_id=r.id),'[]') history from learn.review_items r where not :due or due_at<=now() order by due_at,id""",
        due=due,
    )
    return page.page(
        [
            r | {"prompt_md": pool[str(r["id"])]["prompt_md"]}
            for r in data
            if str(r["id"]) in pool
        ]
    )


class Reveal(Input):
    answer: str = Field(min_length=1)


class Reference(BaseModel):
    reference_md: str


class Schedule(BaseModel):
    next_due_at: datetime
    interval_days: int
    skill_state: str


@router.post("/reviews/{id}/reveal", response_model=Reference)
async def reveal(id: UUID, body: Reveal, db: DB):
    await one(
        db,
        "update learn.review_items set answer=:a where id=:i returning id",
        a=body.answer,
        i=id,
    )
    return {"reference_md": find((await active(db))["reviews"], id)["reference_md"]}


class Grade(Input):
    rating: int = Field(ge=1, le=4)


@router.post("/reviews/{id}/grade", response_model=Schedule)
async def grade(id: UUID, body: Grade, db: DB):
    """Again resets to one day, hard repeats, good doubles, easy triples. Cap at 90 days."""
    r = await one(db, "select * from learn.review_items where id=:i for update", i=id)
    if not r["answer"]:
        conflict("Answer before grading")
    n = min(90, max(1, r["interval_days"] * (body.rating - 1)))
    due = now() + timedelta(days=n)
    await execute(
        db,
        "insert into learn.review_history(review_id,rating) values(:i,:r)",
        i=id,
        r=body.rating,
    )
    await execute(
        db,
        "update learn.review_items set due_at=:d,interval_days=:n,answer=null where id=:i",
        i=id,
        d=due,
        n=n,
    )
    sid = r["skill_id"]
    if body.rating >= 3:
        await execute(
            db,
            "update learn.skills set state='retained',retained_at=now() where id=:s and state='independent' and independent_at<=now()-interval '7 days'",
            s=sid,
        )
    elif body.rating == 1:
        await execute(
            db,
            "update learn.skills set state='independent',retained_at=null,independent_at=now() where id=:s and state='retained'",
            s=sid,
        )
    return {
        "next_due_at": due,
        "interval_days": n,
        "skill_state": (
            await one(db, "select state from learn.skills where id=:s", s=sid)
        )["state"],
    }


class EvidenceItem(BaseModel):
    attempt_id: UUID
    at: datetime
    kind: str
    summary: str


class EvidenceRow(BaseModel):
    skill_id: UUID
    state: str
    independent_passes: int
    assisted_passes: int
    failed: int
    retained_at: datetime | None
    items: list[EvidenceItem]


class EvidenceMatrix(BaseModel):
    rows: list[EvidenceRow]


@router.get("/evidence", response_model=EvidenceMatrix)
async def evidence(db: DB):
    data = await rows(
        db,
        """select s.id skill_id,state,retained_at,count(*) filter(where a.status='passed' and not assisted) independent_passes,
    count(*) filter(where a.status='passed' and assisted) assisted_passes,count(*) filter(where a.status in ('failed','timeout','error')) failed,
    coalesce(jsonb_agg(jsonb_build_object('attempt_id',a.id,'at',a.created_at,'kind',a.status,'summary',(e.content->>'title') || ' · ' || case when assisted then 'assisted' else 'unaided' end || ' · ' || a.status)
    order by a.created_at desc) filter(where a.id is not null),'[]') items from learn.skills s left join learn.exercise_versions e on e.skill_id=s.id
    left join learn.attempts a on a.version_id=e.id and a.mode='submit' group by s.id order by slug""",
    )
    return {"rows": data}
