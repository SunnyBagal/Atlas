"""Saved jobs, matches and skill gaps. Nothing here contacts another site."""

from datetime import date, datetime
from typing import Any, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, field_validator, model_validator

from atlas.core.auth import Once
from atlas.core.db import DB, Page, check, encode, execute, first, now, one, rows
from atlas.core.jobs import audit
from atlas.core.models import Handoff, Input, ListPage, Transfer
from atlas.core.records import artifact, transfer

from . import matching
from .parsing import canonical_url, duplicates, parse_csv, parse_text
from .profile import Line, Note, Url, duplicate
from .store import (
    JOB,
    MATCH,
    hydrate,
    load_criteria,
    load_job,
    load_profile,
    load_requirements,
    load_skills,
    lock,
    outdated,
    pure_requirements,
    pure_skills,
    today,
)
from .terms import canonical

router = APIRouter()
Mode = Literal["remote", "hybrid", "onsite"]
Advice = Literal["apply", "investigate", "stretch", "skip"]


class RequirementInput(Input):
    text: str = Field(min_length=1, max_length=500)
    kind: Literal["required", "preferred"] = "required"
    skill_id: UUID | None = None
    years: int | None = Field(None, ge=0, le=60)

    @field_validator("text")
    @classmethod
    def not_blank(cls, value):
        if not value.strip():
            raise ValueError("The requirement is empty")
        return value.strip()


class RequirementPatch(RequirementInput):
    id: UUID | None = None


class Requirement(RequirementInput):
    id: UUID


class JobFields(Input):
    location: Line | None = None
    work_mode: Mode | None = None
    seniority: Line | None = None
    source_url: Url | None = None
    source_name: Line = "manual"
    external_id: Line | None = None
    posted_on: date | None = None
    closes_on: date | None = None
    compensation: Note | None = None
    description: str = Field("", max_length=100000)
    eligibility_note: Note | None = None


class JobInput(JobFields):
    title: Line
    employer: Line
    requirements: list[RequirementInput] = Field([], max_length=100)
    allow_similar: bool = False


class JobProposal(JobFields):
    """What was found in the text. The owner completes and saves it."""

    title: Line | None
    employer: Line | None
    requirements: list[RequirementInput]


class JobPatch(Input):
    version: int
    title: Line = ""
    employer: Line = ""
    location: Line | None = None
    work_mode: Mode | None = None
    seniority: Line | None = None
    source_url: Url | None = None
    source_name: Line = "manual"
    external_id: Line | None = None
    posted_on: date | None = None
    closes_on: date | None = None
    compensation: Note | None = None
    description: str = Field("", max_length=100000)
    eligibility_note: Note | None = None
    requirements: list[RequirementPatch] = Field([], max_length=100)


class MatchSummary(BaseModel):
    id: UUID
    fit: int | None
    confidence: int
    recommendation: Advice
    stale: bool


class Job(BaseModel):
    id: UUID
    version: int
    title: str
    employer: str
    location: str | None
    work_mode: Mode | None
    seniority: str | None
    source_url: str | None
    source_name: str
    external_id: str | None
    posted_on: date | None
    closes_on: date | None
    checked_at: datetime | None
    availability: Literal["unknown", "open", "closed"]
    stale: bool
    compensation: str | None
    description: str
    requirements: list[Requirement]
    eligibility_note: str | None
    is_demo: bool
    match: MatchSummary | None
    application_id: UUID | None


class Paste(Input):
    text: str | None = Field(None, max_length=200000)
    csv: str | None = Field(None, max_length=2000000)

    @model_validator(mode="after")
    def exactly_one(self):
        if bool((self.text or "").strip()) == bool((self.csv or "").strip()):
            raise ValueError("Send either text or csv")
        return self


class DuplicateHint(BaseModel):
    index: int
    job_id: UUID | None
    reason: str


class Parsed(BaseModel):
    jobs: list[JobProposal]
    warnings: list[str]
    duplicates: list[DuplicateHint]


SAVED = "select id,title,employer,location,canonical_url,source_name,external_id from career.jobs"


@router.post("/jobs/parse", response_model=Parsed)
async def parse(body: Paste, db: DB):
    skills = {
        canonical(s["name"]).lower(): str(s["id"])
        for s in await rows(db, "select id,name from career.skills")
    }
    regions = (await load_profile(db))["eligibility"]
    if body.csv:
        jobs, warnings = parse_csv(body.csv, skills, regions)
    else:
        job, warnings = parse_text(body.text or "", skills, "Job 1", regions)
        jobs = [job]
    return {
        "jobs": jobs,
        "warnings": warnings,
        "duplicates": duplicates(jobs, await rows(db, SAVED)),
    }


@router.get("/jobs", response_model=ListPage[Job])
async def jobs(
    db: DB,
    page: Page,
    q: str | None = None,
    status: Literal["unknown", "open", "closed"] | None = None,
    recommendation: Advice | None = None,
):
    result = await page.query(
        db,
        f"""select {JOB} from career.jobs j where availability=coalesce(cast(:s as text),availability)
    and (cast(:q as text) is null or strpos(lower(title||' '||employer||' '||coalesce(location,'')||' '||description),lower(:q))>0)
    and (cast(:r as text) is null or :r=(select recommendation from career.matches m where m.job_id=j.id order by created_at desc,id limit 1))
    order by created_at desc,id""",
        s=status,
        q=q,
        r=recommendation,
    )
    await hydrate(db, result["items"])
    return result


async def refuse_duplicate(db, data, allow_similar, id=None):
    """Exact copies are refused. Similar ones only need the owner's yes."""
    url = canonical_url(data["source_url"]) if data["source_url"] else None
    same = await first(
        db,
        """select id from career.jobs where id is distinct from cast(:i as uuid) and
    ((external_id=:e and lower(source_name)=lower(:n)) or canonical_url=:u) limit 1""",
        i=id,
        e=data["external_id"],
        n=data["source_name"],
        u=url,
    )
    if same:
        duplicate("This listing is already saved", same["id"])
    if not allow_similar:
        probe = data | {"external_id": None, "source_url": None}
        others = [r for r in await rows(db, SAVED) if r["id"] != id]
        near = duplicates([probe], others)
        if near:
            duplicate(
                "A listing with the same employer, title and location is saved",
                near[0]["job_id"],
                "similar",
            )
    return url


async def save_requirements(db, job_id, items):
    await execute(
        db,
        "delete from career.requirements where job_id=:j and not id=any(:keep)",
        j=job_id,
        keep=[r["id"] for r in items if r.get("id")],
    )
    # Move kept rows out of the way so that positions can be swapped.
    await execute(
        db,
        "update career.requirements set position=position+1000000 where job_id=:j",
        j=job_id,
    )
    for position, r in enumerate(items, 1):
        values = {k: r[k] for k in ("text", "kind", "skill_id", "years")}
        if r.get("id"):
            await one(
                db,
                "update career.requirements set position=:p,text=:text,kind=:kind,skill_id=:skill_id,years=:years where id=:i and job_id=:j returning id",
                i=r["id"],
                j=job_id,
                p=position,
                **values,
            )
        else:
            await execute(
                db,
                "insert into career.requirements(job_id,position,text,kind,skill_id,years) values(:j,:p,:text,:kind,:skill_id,:years)",
                j=job_id,
                p=position,
                **values,
            )


@router.post("/jobs", response_model=Job)
async def add_job(body: JobInput, db: DB):
    data = body.model_dump(exclude={"requirements", "allow_similar"})
    await lock(db, "jobs")
    data["canonical_url"] = await refuse_duplicate(db, data, body.allow_similar)
    row = await one(
        db,
        f"insert into career.jobs({','.join(data)}) values({','.join(':' + k for k in data)}) returning id",
        **data,
    )
    await save_requirements(db, row["id"], body.model_dump()["requirements"])
    await audit(
        db, "created", "job", row["id"], f'Job "{body.title}" at {body.employer} saved'
    )
    return await load_job(db, row["id"])


@router.get("/jobs/{id}", response_model=Job)
async def job(id: UUID, db: DB):
    return await load_job(db, id)


@router.patch("/jobs/{id}", response_model=Job)
async def edit_job(id: UUID, body: JobPatch, db: DB):
    await lock(db, "jobs")
    old = await load_job(db, id, True)
    check(body.version, old["version"])
    sent = body.model_dump(exclude_unset=True, exclude={"version"})
    items = sent.pop("requirements", None)
    data = {k: old[k] for k in JobFields.model_fields} | {
        "title": old["title"],
        "employer": old["employer"],
    }
    data |= sent
    # Only a new exact copy matters here: the owner already accepted this record.
    data["canonical_url"] = await refuse_duplicate(db, data, True, id)
    await execute(
        db,
        f"update career.jobs set {','.join(f'{k}=:{k}' for k in data)},version=version+1 where id=:id",
        id=id,
        **data,
    )
    if items is not None:
        await save_requirements(db, id, [r.model_dump() for r in body.requirements])
    await audit(db, "updated", "job", id, f'Job "{data["title"]}" edited')
    return await load_job(db, id)


class Check(Input):
    availability: Literal["unknown", "open", "closed"]
    note: Note = ""


@router.post("/jobs/{id}/check", response_model=Job)
async def check_job(id: UUID, body: Check, db: DB):
    """The owner looked at the listing. ATLAS never does this on its own."""
    row = await one(
        db,
        "update career.jobs set availability=:a,check_note=:n,checked_at=now(),version=version+1 where id=:i returning title",
        a=body.availability,
        n=body.note,
        i=id,
    )
    await audit(
        db,
        "checked",
        "job",
        id,
        f'Job "{row["title"]}" checked by the owner: {body.availability}',
    )
    return await load_job(db, id)


# Matches


class HardCheck(BaseModel):
    name: Literal["eligibility", "availability", "deadline"]
    status: Literal["ok", "fail", "unknown"]
    reason: str


class Component(BaseModel):
    name: str
    weight: int
    score: float | None
    reason: str
    evidence_ids: list[UUID]


class RequirementState(BaseModel):
    requirement_id: UUID
    state: Literal["evidence", "claimed", "gap", "unknown"]
    evidence_ids: list[UUID]


class Match(BaseModel):
    id: UUID
    job_id: UUID
    created_at: datetime
    stale: bool
    hard: list[HardCheck]
    components: list[Component]
    fit: int | None
    confidence: int
    requirements: list[RequirementState]
    recommendation: Advice
    reasons: list[str]
    closing_step: str | None


async def load_matches(db, ids) -> list[dict[str, Any]]:
    found = {
        m["id"]: m
        for m in await rows(
            db, f"select {MATCH} from career.matches where id=any(:ids)", ids=ids
        )
    }
    if len(found) != len(set(ids)):
        raise HTTPException(404, "Record not found")
    jobs = {
        j["id"]: j
        for j in await rows(
            db,
            "select id,closes_on,checked_at from career.jobs where id=any(:ids)",
            ids=[m["job_id"] for m in found.values()],
        )
    }
    at, day = now(), await today(db)
    for m in found.values():
        m["stale"] = outdated(m, jobs[m["job_id"]], at, day)
    return [found[i] for i in ids]


@router.post("/jobs/{id}/match", response_model=Match)
async def match_job(id: UUID, db: DB):
    item = await load_job(db, id, True)
    profile = await load_profile(db)
    weights = (await load_criteria(db))["weights"]
    result = matching.match(
        matching.Job(
            title=item["title"],
            location=item["location"],
            work_mode=item["work_mode"],
            seniority=item["seniority"],
            eligibility_note=item["eligibility_note"],
            description=item["description"],
            availability=item["availability"],
            checked_at=item["checked_at"],
            closes_on=item["closes_on"],
            requirements=pure_requirements(item["requirements"]),
        ),
        matching.Profile(
            **{k: profile[k] for k in matching.Profile.__dataclass_fields__}
        ),
        pure_skills(await load_skills(db)),
        weights,
        now(),
        await today(db),
    )
    data = {
        k: encode(v) if k in ("hard", "components", "requirements", "reasons") else v
        for k, v in result.items()
    }
    row = await one(
        db,
        f"insert into career.matches(job_id,{','.join(data)}) values(:job,{','.join(':' + k for k in data)}) returning id",
        job=id,
        **data,
    )
    await audit(
        db,
        "matched",
        "job",
        id,
        f'Job "{item["title"]}" matched: {result["recommendation"]}',
    )
    return (await load_matches(db, [row["id"]]))[0]


class MatchComparison(BaseModel):
    a: Match
    b: Match


@router.get("/matches/compare", response_model=MatchComparison)
async def compare(a: UUID, b: UUID, db: DB):
    left, right = await load_matches(db, [a, b])
    return {"a": left, "b": right}


@router.get("/matches/{id}", response_model=Match)
async def match(id: UUID, db: DB):
    return (await load_matches(db, [id]))[0]


# Gaps


class Gap(BaseModel):
    skill: str
    jobs: int
    required: int
    state: Literal["claimed", "gap", "unknown"]
    job_ids: list[UUID]


async def load_gaps(db):
    """Counts only jobs that may still be open."""
    ids = [
        r["id"]
        for r in await rows(
            db,
            "select id from career.jobs where availability<>'closed' and (closes_on is null or closes_on>=:d) order by created_at,id",
            d=await today(db),
        )
    ]
    requirements = await load_requirements(db, ids)
    return matching.gaps(
        [(str(i), pure_requirements(requirements[i])) for i in ids],
        pure_skills(await load_skills(db)),
    )


@router.get("/gaps", response_model=ListPage[Gap])
async def gaps(db: DB, page: Page):
    return page.page(await load_gaps(db))


class GapRequest(Input):
    skill: Line
    note: Note = ""


@router.post("/gaps/request", response_model=Handoff)
async def request_gap(body: GapRequest, db: DB, once: Once):
    """Ask FORGE for practice. Shares the skill and counts, not the employers."""
    if once.cached:
        return once.cached
    name = canonical(body.skill)
    gap = next(
        (g for g in await load_gaps(db) if g["skill"].lower() == name.lower()), None
    )
    if not gap:
        raise HTTPException(404, "No saved job shows this skill as a gap")
    content = (
        f"# Skill gap: {gap['skill']}\n\nAsked for by {gap['jobs']} saved jobs, required by {gap['required']}.\n\n"
        f"Current state: {gap['state']}.\n\nWanted: one small piece of work that shows this skill.\n"
    )
    item = await artifact(
        db, "vector", "skill_gap", f"Skill gap: {gap['skill']}", content, None
    )
    return await transfer(
        db,
        Transfer(
            to="forge",
            intent="Close a skill gap",
            artifact_ids=[item["id"]],
            note=body.note,
            expected_output="A learning artifact that shows the skill",
        ),
        once,
    )
