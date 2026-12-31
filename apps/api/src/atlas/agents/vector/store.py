"""Shared reads for VECTOR. One query per kind of record, never one per row."""

from datetime import date, datetime
from typing import Any

from atlas.core.db import execute, first, now, one, rows

from . import matching
from .terms import canonical, find

PROFILE_FIELDS = "headline,target_roles,seniority,locations,work_modes,eligibility,compensation_note,constraints,links"
EMPTY_PROFILE: dict[str, Any] = {
    "version": 0,
    "headline": "",
    "target_roles": [],
    "seniority": None,
    "locations": [],
    "work_modes": [],
    "eligibility": [],
    "compensation_note": None,
    "constraints": [],
    "links": [],
}
EVIDENCE = "e.id,e.kind,e.title,e.artifact_id,e.url,e.note,e.source_agent,e.confirmed_at,e.created_at"
MATCH = "id,job_id,created_at,stale,hard,components,fit,confidence,requirements,recommendation,reasons,closing_step"
JOB = "id,version,title,employer,location,work_mode,seniority,source_url,source_name,external_id,posted_on,closes_on,checked_at,availability,compensation,description,eligibility_note,is_demo"


async def today(db) -> date:
    """The owner's calendar day, not the server's."""
    return (
        await one(
            db,
            "select (now() at time zone (settings->>'time_zone'))::date d from core.preferences",
        )
    )["d"]


async def lock(db, name):
    await execute(
        db, "select pg_advisory_xact_lock(hashtext(:s))", s="career." + str(name)
    )


async def load_profile(db) -> dict[str, Any]:
    return (
        await first(db, f"select version,{PROFILE_FIELDS} from career.profiles")
        or EMPTY_PROFILE
    )


async def load_criteria(db) -> dict[str, Any]:
    names = list(matching.WEIGHTS)
    row = await first(db, f"select version,{','.join(names)} from career.criteria")
    if not row:
        return {"version": 0, "weights": dict(matching.WEIGHTS)}
    return {"version": row["version"], "weights": {n: row[n] for n in names}}


async def load_skills(db) -> list[dict[str, Any]]:
    """Skills with evidence and their computed level."""
    skills = await rows(
        db, "select id,version,name from career.skills order by lower(name)"
    )
    proof = await rows(
        db,
        f"select s.skill_id,{EVIDENCE} from career.evidence_skills s join career.evidence e on e.id=s.evidence_id order by e.created_at,e.id",
    )
    claims = await rows(
        db,
        """select c.text from career.claims c join career.resume_versions v on v.id=c.version_id
    where v.number=(select max(number) from career.resume_versions x where x.resume_id=v.resume_id)""",
    )
    by_skill: dict[Any, list[dict]] = {}
    for p in proof:
        by_skill.setdefault(p.pop("skill_id"), []).append(p)
    said = set(find("\n".join(c["text"] for c in claims), [s["name"] for s in skills]))
    for s in skills:
        s["evidence"] = by_skill.get(s["id"], [])
        if any(e["confirmed_at"] for e in s["evidence"]):
            s["level"] = "evidenced"
        elif s["evidence"] or canonical(s["name"]) in said:
            s["level"] = "claimed"
        else:
            s["level"] = "unverified"
    return skills


def pure_skills(skills: list[dict[str, Any]]) -> list[matching.Skill]:
    return [
        matching.Skill(
            str(s["id"]),
            s["name"],
            s["level"],
            tuple(str(e["id"]) for e in s["evidence"] if e["confirmed_at"]),
        )
        for s in skills
    ]


def pure_requirements(items: list[dict[str, Any]]) -> list[matching.Requirement]:
    return [
        matching.Requirement(
            str(r["id"]),
            r["text"],
            r["kind"],
            str(r["skill_id"]) if r["skill_id"] else None,
            r["years"],
        )
        for r in items
    ]


async def load_requirements(db, ids) -> dict[Any, list[dict[str, Any]]]:
    result: dict[Any, list[dict]] = {i: [] for i in ids}
    for r in await rows(
        db,
        "select job_id,id,text,kind,skill_id,years from career.requirements where job_id=any(:ids) order by job_id,position",
        ids=list(ids),
    ):
        result[r.pop("job_id")].append(r)
    return result


def outdated(match: dict, job: dict, at: datetime, day: date) -> bool:
    """Data changes are marked by triggers. Time passing is noticed here."""
    checked = job["checked_at"]
    made = match["created_at"]
    limit = matching.STALE_AFTER
    return bool(
        match["stale"]
        or (job["closes_on"] and made.date() <= job["closes_on"] < day)
        or (checked and made - checked <= limit < at - checked)
    )


async def hydrate(db, jobs: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Add requirements, latest match, application and staleness to job rows."""
    ids = [j["id"] for j in jobs]
    if not ids:
        return []
    at, day = now(), await today(db)
    requirements = await load_requirements(db, ids)
    latest = {
        m["job_id"]: m
        for m in await rows(
            db,
            "select distinct on (job_id) job_id,id,fit,confidence,recommendation,stale,created_at from career.matches where job_id=any(:ids) order by job_id,created_at desc,id",
            ids=ids,
        )
    }
    applications = {
        a["job_id"]: a["id"]
        for a in await rows(
            db,
            "select id,job_id from career.applications where job_id=any(:ids)",
            ids=ids,
        )
    }
    for j in jobs:
        m = latest.get(j["id"])
        j["requirements"] = requirements[j["id"]]
        j["stale"] = matching.is_stale(j["checked_at"], j["closes_on"], at, day)
        j["match"] = m and m | {"stale": outdated(m, j, at, day)}
        j["application_id"] = applications.get(j["id"])
    return jobs


async def load_job(db, id, lock_row=False) -> dict[str, Any]:
    row = await one(
        db,
        f"select {JOB} from career.jobs where id=:id"
        + (" for update" if lock_row else ""),
        id=id,
    )
    return (await hydrate(db, [row]))[0]


async def proofs(db) -> list[dict[str, Any]]:
    """Confirmed evidence with the names of the skills it supports."""
    return await rows(
        db,
        """select e.id,e.title,e.note,e.url,
    coalesce(array_agg(s.name order by s.name) filter(where s.id is not null),'{}') skills
    from career.evidence e left join career.evidence_skills x on x.evidence_id=e.id left join career.skills s on s.id=x.skill_id
    where e.confirmed_at is not null group by e.id order by e.created_at,e.id""",
    )
