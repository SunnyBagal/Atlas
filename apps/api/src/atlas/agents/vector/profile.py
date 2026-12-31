"""Career profile, skills, evidence and the inbox of approved handoffs."""

from datetime import datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import (
    AfterValidator,
    BaseModel,
    Field,
    StringConstraints,
    model_validator,
)

from atlas.core.db import DB, Page, check, encode, execute, first, one, rows
from atlas.core.jobs import audit
from atlas.core.models import Artifact, Input, ListPage, Slug
from atlas.core.records import ART, read_artifact

from .parsing import safe_url
from .store import (
    EVIDENCE,
    PROFILE_FIELDS,
    load_criteria,
    load_profile,
    load_skills,
    lock,
)

router = APIRouter()

Line = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)
]
Note = Annotated[str, StringConstraints(max_length=4000)]


def web(value: str) -> str:
    if safe_url(value) is None:
        raise ValueError("Use a web address that starts with http:// or https://")
    return value.strip()


Url = Annotated[str, AfterValidator(web)]


class Region(Input):
    region: Line
    status: Literal["yes", "no", "unknown"]
    note: Note = ""


class Link(Input):
    label: Line
    url: Url


class ProfileInput(Input):
    version: int = Field(ge=0)
    headline: str = Field("", max_length=300)
    target_roles: list[Line] = Field([], max_length=20)
    seniority: Line | None = None
    locations: list[Line] = Field([], max_length=30)
    work_modes: list[Literal["remote", "hybrid", "onsite"]] = Field([], max_length=3)
    eligibility: list[Region] = Field([], max_length=50)
    compensation_note: Note | None = None
    constraints: list[Line] = Field([], max_length=30)
    links: list[Link] = Field([], max_length=20)

    @model_validator(mode="after")
    def regions_once(self):
        names = [r.region.lower() for r in self.eligibility]
        if len(names) != len(set(names)):
            raise ValueError("Each region may appear once")
        return self


class Completeness(BaseModel):
    missing: list[str]


class CareerProfile(ProfileInput):
    completeness: Completeness


async def public_profile(db):
    row = await load_profile(db)
    wanted = "headline target_roles seniority locations work_modes eligibility links"
    missing = [k for k in wanted.split() if not row[k]]
    have = await one(
        db,
        "select exists(select 1 from career.skills) skills,exists(select 1 from career.resumes) resume",
    )
    missing += [k for k, present in have.items() if not present]
    return row | {"completeness": {"missing": missing}}


@router.get("/profile", response_model=CareerProfile)
async def profile(db: DB):
    return await public_profile(db)


@router.put("/profile", response_model=CareerProfile)
async def save_profile(body: ProfileInput, db: DB):
    await lock(db, "profile")
    check(body.version, (await load_profile(db))["version"])
    data = body.model_dump(exclude={"version"})
    data |= {k: encode(data[k]) for k in ("eligibility", "links")}
    row = await one(
        db,
        f"""insert into career.profiles({PROFILE_FIELDS}) values({",".join(":" + k for k in PROFILE_FIELDS.split(","))})
    on conflict(workspace_id) do update set version=career.profiles.version+1,{",".join(f"{k}=excluded.{k}" for k in PROFILE_FIELDS.split(","))} returning id""",
        **data,
    )
    await audit(db, "updated", "career_profile", row["id"], "Career profile updated")
    return await public_profile(db)


def duplicate(message: str, id, code="duplicate"):
    raise HTTPException(
        409, {"code": code, "message": message, "details": {"id": str(id)}}
    )


# Criteria


class Weights(Input):
    skills: int = Field(ge=0, le=100, strict=True)
    scope: int = Field(ge=0, le=100, strict=True)
    location: int = Field(ge=0, le=100, strict=True)
    learning: int = Field(ge=0, le=100, strict=True)
    preference: int = Field(ge=0, le=100, strict=True)

    @model_validator(mode="after")
    def total(self):
        if sum(self.model_dump().values()) != 100:
            raise ValueError("Weights must add up to 100")
        return self


class Criteria(Input):
    version: int = Field(ge=0)
    weights: Weights


@router.get("/criteria", response_model=Criteria)
async def criteria(db: DB):
    return await load_criteria(db)


@router.put("/criteria", response_model=Criteria)
async def save_criteria(body: Criteria, db: DB):
    await lock(db, "criteria")
    check(body.version, (await load_criteria(db))["version"])
    data = body.weights.model_dump()
    row = await one(
        db,
        f"""insert into career.criteria({",".join(data)}) values({",".join(":" + k for k in data)})
    on conflict(workspace_id) do update set version=career.criteria.version+1,{",".join(f"{k}=excluded.{k}" for k in data)} returning id""",
        **data,
    )
    await audit(db, "updated", "career_criteria", row["id"], "Match weights changed")
    return await load_criteria(db)


# Skills and evidence


class CareerEvidence(BaseModel):
    id: UUID
    kind: Literal["artifact", "link", "owner"]
    title: str
    artifact_id: UUID | None
    url: str | None
    note: str
    source_agent: Slug | None
    confirmed_at: datetime | None
    created_at: datetime


class CareerSkill(BaseModel):
    id: UUID
    version: int
    name: str
    level: Literal["unverified", "claimed", "evidenced"]
    evidence: list[CareerEvidence]


class SkillInput(Input):
    name: Line


class SkillPatch(SkillInput):
    version: int


async def get_skill(db, id):
    found = next((s for s in await load_skills(db) if s["id"] == id), None)
    if not found:
        raise HTTPException(404, "Record not found")
    return found


async def free_name(db, name, id=None):
    if other := await first(
        db,
        "select id from career.skills where lower(name)=lower(:n) and id is distinct from cast(:i as uuid)",
        n=name,
        i=id,
    ):
        duplicate("You already list this skill", other["id"])


@router.get("/skills", response_model=ListPage[CareerSkill])
async def skills(db: DB, page: Page):
    return page.page(await load_skills(db))


@router.post("/skills", response_model=CareerSkill)
async def add_skill(body: SkillInput, db: DB):
    await lock(db, "skills")
    await free_name(db, body.name)
    row = await one(
        db, "insert into career.skills(name) values(:n) returning id", n=body.name
    )
    await audit(db, "created", "skill", row["id"], f'Skill "{body.name}" added')
    return await get_skill(db, row["id"])


@router.patch("/skills/{id}", response_model=CareerSkill)
async def rename_skill(id: UUID, body: SkillPatch, db: DB):
    await lock(db, "skills")
    old = await one(
        db, "select version,name from career.skills where id=:i for update", i=id
    )
    check(body.version, old["version"])
    await free_name(db, body.name, id)
    await execute(
        db,
        "update career.skills set name=:n,version=version+1 where id=:i",
        n=body.name,
        i=id,
    )
    await audit(
        db, "updated", "skill", id, f'Skill "{old["name"]}" renamed to "{body.name}"'
    )
    return await get_skill(db, id)


@router.delete("/skills/{id}", status_code=204)
async def delete_skill(id: UUID, db: DB):
    row = await one(db, "delete from career.skills where id=:i returning name", i=id)
    await audit(db, "deleted", "skill", id, f'Skill "{row["name"]}" removed')


class EvidenceInput(Input):
    skill_ids: list[UUID] = Field([], max_length=50)
    kind: Literal["artifact", "link", "owner"]
    title: Line
    artifact_id: UUID | None = None
    url: Url | None = None
    note: Note = ""

    @model_validator(mode="after")
    def reference(self):
        if (self.kind == "artifact") != (self.artifact_id is not None):
            raise ValueError(
                "Artifact evidence needs an artifact, other kinds have none"
            )
        if self.kind == "link" and not self.url:
            raise ValueError("Link evidence needs a url")
        return self


async def get_evidence(db, id):
    return await one(db, f"select {EVIDENCE} from career.evidence e where id=:i", i=id)


@router.get("/evidence", response_model=ListPage[CareerEvidence])
async def evidence(db: DB, page: Page):
    return await page.query(
        db, f"select {EVIDENCE} from career.evidence e order by created_at desc,id"
    )


@router.post("/evidence", response_model=CareerEvidence)
async def add_evidence(body: EvidenceInput, db: DB):
    wanted = set(body.skill_ids)
    found = await rows(
        db, "select id from career.skills where id=any(:ids)", ids=list(wanted)
    )
    if len(found) != len(wanted):
        raise HTTPException(404, "Unknown skill")
    source = None
    if body.artifact_id:
        # Refuses artifacts of other agents without an approved handoff.
        _, item = await read_artifact(db, body.artifact_id, "vector")
        source = item["agent"]
        await lock(db, body.artifact_id)
        links = await rows(
            db,
            """select e.id,s.skill_id from career.evidence e left join career.evidence_skills s on s.evidence_id=e.id
        where e.artifact_id=:a order by e.created_at""",
            a=body.artifact_id,
        )
        # Skills not covered yet get their own item, so each is confirmed separately.
        fresh = wanted - {x["skill_id"] for x in links}
        if links and not fresh:
            same = next((x for x in links if x["skill_id"] in wanted), links[0])
            return await get_evidence(db, same["id"])
        wanted = fresh
    row = await one(
        db,
        "insert into career.evidence(kind,title,artifact_id,url,note,source_agent) values(:k,:t,:a,:u,:n,:s) returning id",
        k=body.kind,
        t=body.title,
        a=body.artifact_id,
        u=body.url,
        n=body.note,
        s=source,
    )
    await execute(
        db,
        "insert into career.evidence_skills(evidence_id,skill_id,artifact_id) select :e,unnest(cast(:s as uuid[])),:a",
        e=row["id"],
        s=sorted(wanted),
        a=body.artifact_id,
    )
    await audit(
        db,
        "created",
        "evidence",
        row["id"],
        f'Evidence "{body.title}" added, not confirmed yet',
    )
    return await get_evidence(db, row["id"])


@router.post("/evidence/{id}/confirm", response_model=CareerEvidence)
async def confirm_evidence(id: UUID, db: DB):
    old = await one(
        db,
        "select title,confirmed_at from career.evidence where id=:i for update",
        i=id,
    )
    if not old["confirmed_at"]:
        await execute(
            db, "update career.evidence set confirmed_at=now() where id=:i", i=id
        )
        await audit(
            db, "confirmed", "evidence", id, f'Evidence "{old["title"]}" confirmed'
        )
    return await get_evidence(db, id)


@router.delete("/evidence/{id}", status_code=204)
async def delete_evidence(id: UUID, db: DB):
    row = await one(db, "delete from career.evidence where id=:i returning title", i=id)
    await audit(db, "deleted", "evidence", id, f'Evidence "{row["title"]}" removed')


class InboxItem(BaseModel):
    handoff_id: UUID
    sender: Slug = Field(alias="from")
    note: str
    artifacts: list[Artifact]


INBOX = """from core.handoffs h join core.approvals p on p.id=h.approval_id and p.status='approved'
    join core.handoff_artifacts x on x.handoff_id=h.id join core.artifacts a on a.id=x.artifact_id
    where h.recipient='vector' and h.status in ('accepted','completed') and h.hop_count=1
    and not exists(select 1 from career.evidence e where e.artifact_id=a.id)"""


@router.get("/inbox", response_model=ListPage[InboxItem])
async def inbox(db: DB, page: Page):
    result: dict[str, Any] = await page.query(
        db,
        f"""select h.id handoff_id,h.sender as "from",h.note,array_agg(a.id order by a.id) ids {INBOX}
    group by h.id order by h.created_at desc,h.id""",
    )
    ids = [i for item in result["items"] for i in item["ids"]]
    found = {
        a["id"]: a
        for a in await rows(
            db, f"select {ART} from core.artifacts where id=any(:ids)", ids=ids
        )
    }
    for item in result["items"]:
        item["artifacts"] = [found[i] for i in item.pop("ids")]
    return result
