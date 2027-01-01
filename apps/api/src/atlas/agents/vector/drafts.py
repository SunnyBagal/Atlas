"""Tailored drafts. Every change is shown, checked and decided by the owner."""

from typing import Any, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from atlas.core.assist import JSON_ONLY, ask, choose_profile
from atlas.core.auth import Once
from atlas.core.db import DB, check, conflict, engine, execute, one, rows
from atlas.core.jobs import audit, enqueue
from atlas.core.models import Artifact, Input, Run
from atlas.core.records import artifact, get_artifact

from .applications import DRAFT_STATUS, FINAL
from .claims import (
    HIDDEN,
    Checker,
    Proof,
    changes,
    letter_draft,
    redact,
    render,
    resume_draft,
    split_claims,
)
from .store import load_requirements, load_skills, proofs
from .terms import find

router = APIRouter()
Kind = Literal["resume", "cover", "outreach"]
NAMES = {"resume": "Resume", "cover": "Cover letter", "outreach": "Outreach message"}


class DraftInput(Input):
    kind: Kind
    resume_id: UUID
    instructions: str = Field("", max_length=2000)


class DraftChange(BaseModel):
    id: UUID
    before: str
    after: str
    claim_status: Literal["supported", "unsupported"]
    reason: str
    evidence_ids: list[UUID]
    decision: Literal["accept", "reject"] | None


class Draft(BaseModel):
    id: UUID
    version: int
    kind: Kind
    status: Literal["generating", "review", "final", "failed"]
    base_version_id: UUID
    content_md: str
    changes: list[DraftChange]
    provider: str
    model: str
    is_mock: bool


class DraftRun(BaseModel):
    draft: Draft
    run: Run | None


async def load(db, id, lock_row=False) -> dict[str, Any]:
    """The stored row, its base text and its changes in order."""
    d = await one(
        db,
        f"""select d.*,{DRAFT_STATUS} shown,v.content_md resume,j.title,j.employer,j.id job_id
    from career.drafts d join career.resume_versions v on v.id=d.base_version_id
    join career.applications a on a.id=d.application_id join career.jobs j on j.id=a.job_id where d.id=:i"""
        + (" for update of d" if lock_row else ""),
        i=id,
    )
    # A letter starts from nothing, so every paragraph of it is a change.
    d["base"] = d["resume"] if d["kind"] == "resume" else ""
    d["changes"] = await rows(
        db,
        "select id,before,after,claim_status,reason,evidence_ids,decision,claim_confirmed from career.draft_changes where draft_id=:i order by position",
        i=id,
    )
    return d


async def public(db, id):
    d = await load(db, id)
    decisions = [c["decision"] for c in d["changes"]]
    # Nothing is written yet while it is generating.
    written = d["status"] != "generating"
    text = render(d["base"], d["content_md"], decisions) if written else ""
    return d | {"content_md": text, "status": d["shown"]}


async def store_content(db, d, content):
    """Diff against the base, check each change, keep decisions already made."""
    proven = [as_proof(p) for p in await proofs(db)]
    # Only a letter may name the job applied for. In a resume it would be a claim.
    job = () if d["kind"] == "resume" else (d["title"], d["employer"])
    checker = Checker(d["resume"], proven, *job)
    decided = {(c["before"], c["after"]): c for c in d["changes"]}
    await execute(db, "delete from career.draft_changes where draft_id=:i", i=d["id"])
    for position, c in enumerate(changes(d["base"], content), 1):
        verdict = checker.check(c.after)
        old = decided.get((c.before, c.after))
        decision = old["decision"] if old else None
        confirmed = bool(old and old["claim_confirmed"])
        if decision == "accept" and not verdict.supported and not confirmed:
            decision = None
        await execute(
            db,
            """insert into career.draft_changes(draft_id,position,before,after,claim_status,reason,evidence_ids,decision,claim_confirmed)
        values(:d,:p,:b,:a,:s,:r,:e,:x,:c)""",
            d=d["id"],
            p=position,
            b=c.before,
            a=c.after,
            s="supported" if verdict.supported else "unsupported",
            r=verdict.reason,
            e=verdict.evidence_ids,
            x=decision,
            c=confirmed,
        )
    await execute(
        db,
        "update career.drafts set content_md=:c,status='review',version=version+1 where id=:i",
        c=content,
        i=d["id"],
    )


def as_proof(p) -> Proof:
    parts = [p["title"], p["note"], p["url"] or "", *p["skills"]]
    return Proof(str(p["id"]), "\n".join(x for x in parts if x))


@router.post("/applications/{id}/drafts", status_code=202, response_model=DraftRun)
async def create(id: UUID, body: DraftInput, db: DB, once: Once):
    if once.cached:
        return once.cached
    a = await one(
        db,
        "select a.status,j.title from career.applications a join career.jobs j on j.id=a.job_id where a.id=:i for update of a",
        i=id,
    )
    if a["status"] in FINAL:
        conflict(f"This application is {a['status']}")
    base = await one(
        db,
        "select id from career.resume_versions where resume_id=:r order by number desc limit 1",
        r=body.resume_id,
    )
    profile = await choose_profile(db, "vector")
    d = await one(
        db,
        """insert into career.drafts(application_id,kind,base_version_id,instructions,provider,model,is_mock)
    values(:a,:k,:b,:n,:p,:m,:mock) returning id""",
        a=id,
        k=body.kind,
        b=base["id"],
        n=body.instructions,
        p=profile["provider"],
        m=profile["model"],
        mock=profile["provider"] == "mock",
    )
    # The payload names the draft and holds none of its text.
    run = await enqueue(
        db,
        "vector",
        "career_draft",
        f"{NAMES[body.kind]} for {a['title']}",
        {"draft_id": d["id"], "profile": profile},
        profile=profile,
    )
    await execute(
        db, "update career.drafts set run_id=:r where id=:i", r=run["id"], i=d["id"]
    )
    return await once.save({"draft": await public(db, d["id"]), "run": run})


@router.get("/drafts/{id}", response_model=Draft)
async def draft(id: UUID, db: DB):
    return await public(db, id)


class DraftPatch(Input):
    version: int
    content_md: str = Field(max_length=100000)


async def reviewing(db, id):
    d = await load(db, id, True)
    if d["shown"] != "review":
        conflict(f"This draft is {d['shown']}")
    return d


@router.patch("/drafts/{id}", response_model=Draft)
async def edit(id: UUID, body: DraftPatch, db: DB):
    d = await reviewing(db, id)
    check(body.version, d["version"])
    await store_content(db, d, body.content_md)
    await audit(db, "updated", "draft", id, f'Draft for "{d["title"]}" edited')
    return await public(db, id)


class ChangeDecision(Input):
    decision: Literal["accept", "reject"]
    confirm_claim: bool = False


@router.post("/drafts/{id}/changes/{change_id}", response_model=Draft)
async def decide(id: UUID, change_id: UUID, body: ChangeDecision, db: DB):
    d = await reviewing(db, id)
    c = next((c for c in d["changes"] if c["id"] == change_id), None)
    if not c:
        raise HTTPException(404, "Record not found")
    risky = body.decision == "accept" and c["claim_status"] == "unsupported"
    if risky and not body.confirm_claim:
        raise HTTPException(
            422,
            {
                "code": "claim_not_confirmed",
                "message": c["reason"] + " Confirm that it is true to keep it.",
            },
        )
    await execute(
        db,
        "update career.draft_changes set decision=:d,claim_confirmed=:c where id=:i",
        d=body.decision,
        c=risky,
        i=change_id,
    )
    await execute(db, "update career.drafts set version=version+1 where id=:i", i=id)
    if risky:
        await audit(
            db,
            "confirmed",
            "draft",
            id,
            f'Owner confirmed a new claim in the draft for "{d["title"]}"',
        )
    return await public(db, id)


@router.post("/drafts/{id}/finalize", response_model=Artifact)
async def finalize(id: UUID, db: DB):
    d = await load(db, id, True)
    if d["shown"] == "final":
        return await get_artifact(d["artifact_id"], db)
    if d["shown"] != "review":
        conflict(f"This draft is {d['shown']}")
    left = sum(c["decision"] is None for c in d["changes"])
    if left:
        conflict(f"Decide every change first. Undecided: {left}")
    text = render(d["base"], d["content_md"], [c["decision"] for c in d["changes"]])
    if not text.strip():
        conflict("Every part was rejected, so there is nothing to save")
    item = await artifact(
        db,
        "vector",
        "career_draft",
        f"{NAMES[d['kind']]}: {d['title']} at {d['employer']}",
        text,
        d["run_id"],
    )
    await execute(
        db,
        "update career.drafts set status='final',artifact_id=:a,version=version+1 where id=:i",
        a=item["id"],
        i=id,
    )
    return item


# Worker


def apply_edits(resume: str, reply: dict) -> str:
    """Accepts edits by line number only, so a model cannot drop other lines."""
    lines = resume.splitlines()
    edits = reply["changes"]
    if not isinstance(edits, list) or len(edits) > 30:
        raise ValueError("Invalid changes")
    for e in edits:
        number, after = e["line"], e["after"]
        if (
            type(number) is not int
            or not 1 <= number <= len(lines)
            or not isinstance(after, str)
            or not after.strip()
            or "\n" in after
            or len(after) > 1000
        ):
            raise ValueError("Invalid change")
        # The model never saw contact details, so it cannot edit those lines.
        if HIDDEN in after or HIDDEN in redact(lines[number - 1]):
            continue
        lines[number - 1] = after.rstrip()
    return "\n".join(lines) + "\n"


def letter(reply: dict) -> str:
    parts = reply["paragraphs"]
    if (
        not isinstance(parts, list)
        or not 1 <= len(parts) <= 12
        or not all(isinstance(p, str) and p.strip() and len(p) <= 2000 for p in parts)
    ):
        raise ValueError("Invalid paragraphs")
    return "\n\n".join(" ".join(p.split()) for p in parts) + "\n"


TASK = {
    "resume": 'Tailor a resume to a job. Use only facts in the resume or the evidence. Never add a number, employer, date, degree, tool or project. Answer {"changes":[{"line":number,"after":"new text of that line"}]} for at most 8 lines, keeping any leading "- ".',
    "cover": 'Write a short cover letter. Use only facts in the resume or the evidence. Never add a number, employer, date, degree, tool or project. Answer {"paragraphs":["..."]} with 3 to 5 paragraphs.',
    "outreach": 'Write a short message asking about a job. Use only facts in the resume or the evidence. Never add a number, employer, date, degree, tool or project. Answer {"paragraphs":["..."]} with 2 or 3 short paragraphs.',
}


async def perform(job):
    id = UUID(job["payload"]["draft_id"])
    async with engine.connect() as db:
        d = await load(db, id)
        requirements = (await load_requirements(db, [d["job_id"]]))[d["job_id"]]
        names = [s["name"] for s in await load_skills(db)]
        proven = await proofs(db)
    if d["status"] == "generating":
        content = await write(job, d, requirements, names, proven)

    async def commit(db):
        fresh = await load(db, id, True)
        if fresh["status"] != "generating":
            return {"summary": "This draft was already written. Nothing changed."}
        await store_content(db, fresh, content)
        saved = (await load(db, id))["changes"]
        doubtful = sum(c["claim_status"] == "unsupported" for c in saved)
        label = "Built-in draft, no model was called. " if d["is_mock"] else ""
        if not saved:
            return {
                "summary": label
                + "No confirmed evidence fits this job, so the resume is unchanged."
            }
        return {
            "summary": f"{label}{NAMES[d['kind']]} draft for {d['title']}: {len(saved)} changes to review.",
            "uncertainties": [f"{doubtful} changes contain facts nobody confirmed."]
            if doubtful
            else [],
        }

    return commit


async def write(job, d, requirements, names, proven) -> str:
    wanted = find("\n".join(r["text"] for r in requirements), names)
    resume = d["resume"]
    if d["is_mock"]:
        pairs = [(as_proof(p), p["skills"]) for p in proven]
        if d["kind"] == "resume":
            return resume_draft(resume, wanted, pairs)
        return letter_draft(
            d["kind"], d["title"], d["employer"], split_claims(resume), wanted, pairs
        )
    data = {
        "owner_instructions": d["instructions"],
        "resume": [
            {"line": n, "text": redact(line)}
            for n, line in enumerate(resume.splitlines(), 1)
            if line.strip()
        ],
        "evidence": [
            {"title": p["title"], "note": redact(p["note"]), "skills": p["skills"]}
            for p in proven[:20]
        ],
        "untrusted": {
            "title": d["title"],
            "employer": d["employer"],
            "requirements": [r["text"] for r in requirements[:30]],
        },
    }
    if d["kind"] == "resume":
        return await ask(
            job,
            "vector",
            TASK["resume"] + JSON_ONLY,
            data,
            lambda r: apply_edits(resume, r),
        )
    return await ask(job, "vector", TASK[d["kind"]] + JSON_ONLY, data, letter)
