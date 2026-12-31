"""Resume versions and the claims in them. A saved version never changes."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, field_validator

from atlas.core.auth import digest
from atlas.core.db import DB, Page, execute, one, rows
from atlas.core.jobs import audit
from atlas.core.models import Input, ListPage

from .claims import split_claims
from .profile import Line

router = APIRouter()
MAX_CLAIMS = 500


class Claim(BaseModel):
    id: UUID
    text: str
    status: Literal["confirmed", "unconfirmed"]
    evidence_ids: list[UUID]


class ResumeVersion(BaseModel):
    id: UUID
    number: int
    sha256: str
    created_at: datetime
    reason: str


class CurrentResume(BaseModel):
    id: UUID
    content_md: str
    claims: list[Claim]


class Resume(BaseModel):
    id: UUID
    name: str
    versions: list[ResumeVersion]
    current: CurrentResume


class Content(Input):
    content_md: str = Field(min_length=1, max_length=100000)

    @field_validator("content_md")
    @classmethod
    def not_blank(cls, value):
        if not value.strip():
            raise ValueError("The resume is empty")
        return value


class ResumeInput(Content):
    name: Line


class VersionInput(Content):
    reason: str = Field("", max_length=1000)


CLAIM = """select c.id,c.version_id,c.text,c.status,array(select evidence_id from career.claim_evidence x where x.claim_id=c.id order by evidence_id) evidence_ids
    from career.claims c"""


async def load(db, resumes):
    ids = [r["id"] for r in resumes]
    versions = await rows(
        db,
        "select id,resume_id,number,sha256,created_at,reason from career.resume_versions where resume_id=any(:ids) order by number desc",
        ids=ids,
    )
    latest = {
        r["id"]: next(v for v in versions if v["resume_id"] == r["id"]) for r in resumes
    }
    current = [v["id"] for v in latest.values()]
    texts = {
        t["id"]: t["content_md"]
        for t in await rows(
            db,
            "select id,content_md from career.resume_versions where id=any(:ids)",
            ids=current,
        )
    }
    claims = await rows(
        db, CLAIM + " where c.version_id=any(:ids) order by c.position", ids=current
    )
    for r in resumes:
        v = latest[r["id"]]["id"]
        r["versions"] = [x for x in versions if x["resume_id"] == r["id"]]
        r["current"] = {
            "id": v,
            "content_md": texts[v],
            "claims": [c for c in claims if c["version_id"] == v],
        }
    return resumes


async def get(db, id):
    return (
        await load(
            db, [await one(db, "select id,name from career.resumes where id=:i", i=id)]
        )
    )[0]


async def add_version(db, resume_id, content, reason):
    """Claims whose text did not change keep their status and evidence."""
    claims = split_claims(content)
    if len(claims) > MAX_CLAIMS:
        raise HTTPException(422, f"Use at most {MAX_CLAIMS} bullet lines")
    v = await one(
        db,
        """insert into career.resume_versions(resume_id,number,sha256,content_md,reason)
    values(:r,(select coalesce(max(number),0)+1 from career.resume_versions where resume_id=:r),:h,:c,:why) returning id,number""",
        r=resume_id,
        h=digest(content),
        c=content,
        why=reason,
    )
    await execute(
        db,
        """with old as (select distinct on (c.text) c.id,c.text,c.status from career.claims c join career.resume_versions p on p.id=c.version_id
      where p.resume_id=:r and p.number=:n-1 order by c.text,c.position),
    added as (insert into career.claims(version_id,position,text,status)
      select :v,t.position,t.text,coalesce(old.status,'unconfirmed') from unnest(cast(:texts as text[])) with ordinality t(text,position)
      left join old on old.text=t.text returning id,text)
    insert into career.claim_evidence(claim_id,evidence_id)
      select added.id,x.evidence_id from added join old on old.text=added.text join career.claim_evidence x on x.claim_id=old.id""",
        r=resume_id,
        n=v["number"],
        v=v["id"],
        texts=claims,
    )
    return v["number"]


@router.get("/resumes", response_model=ListPage[Resume])
async def resumes(db: DB, page: Page):
    result = await page.query(
        db, "select id,name from career.resumes order by created_at desc,id"
    )
    if result["items"]:
        await load(db, result["items"])
    return result


@router.post("/resumes", response_model=Resume)
async def add_resume(body: ResumeInput, db: DB):
    r = await one(
        db, "insert into career.resumes(name) values(:n) returning id", n=body.name
    )
    await add_version(db, r["id"], body.content_md, "First version")
    await audit(db, "created", "resume", r["id"], f'Resume "{body.name}" added')
    return await get(db, r["id"])


@router.get("/resumes/{id}", response_model=Resume)
async def resume(id: UUID, db: DB):
    return await get(db, id)


@router.post("/resumes/{id}/versions", response_model=Resume)
async def new_version(id: UUID, body: VersionInput, db: DB):
    r = await one(db, "select name from career.resumes where id=:i for update", i=id)
    number = await add_version(db, id, body.content_md, body.reason)
    await audit(
        db, "updated", "resume", id, f'Resume "{r["name"]}" saved as version {number}'
    )
    return await get(db, id)


class ClaimPatch(Input):
    status: Literal["confirmed", "unconfirmed"]
    evidence_ids: list[UUID] = Field([], max_length=50)


@router.patch("/claims/{id}", response_model=Claim)
async def review_claim(id: UUID, body: ClaimPatch, db: DB):
    await one(
        db,
        "update career.claims set status=:s where id=:i returning id",
        s=body.status,
        i=id,
    )
    await execute(db, "delete from career.claim_evidence where claim_id=:i", i=id)
    await execute(
        db,
        "insert into career.claim_evidence(claim_id,evidence_id) select :i,unnest(cast(:e as uuid[]))",
        i=id,
        e=sorted(set(body.evidence_ids)),
    )
    await audit(db, "updated", "claim", id, f"Resume claim marked {body.status}")
    return await one(db, CLAIM + " where c.id=:i", i=id)
