"""Job fit rules. Pure and typed: no model, no database, no clock.

`fit` is a weighted mean over the components we know something about and
`confidence` is the weight of those components. Missing data therefore lowers
confidence and never silently lowers or raises fit.
"""

import re
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import Any, Literal, TypedDict

from .terms import UNCLEAR, alternatives, canonical

STALE_AFTER = timedelta(days=14)
WEIGHTS = {"skills": 40, "scope": 20, "location": 15, "learning": 15, "preference": 10}
Level = Literal["unverified", "claimed", "evidenced"]
State = Literal["evidence", "claimed", "gap", "unknown"]
Status = Literal["ok", "fail", "unknown"]
Recommendation = Literal["apply", "investigate", "stretch", "skip"]


@dataclass(frozen=True)
class Skill:
    id: str
    name: str
    level: Level = "unverified"
    evidence_ids: tuple[str, ...] = ()


@dataclass(frozen=True)
class Requirement:
    id: str
    text: str
    kind: Literal["required", "preferred"] = "required"
    skill_id: str | None = None
    years: int | None = None


@dataclass(frozen=True)
class Job:
    title: str
    location: str | None = None
    work_mode: str | None = None
    seniority: str | None = None
    eligibility_note: str | None = None
    availability: str = "unknown"
    checked_at: datetime | None = None
    closes_on: date | None = None
    requirements: Sequence[Requirement] = ()


@dataclass(frozen=True)
class Profile:
    target_roles: Sequence[str] = ()
    seniority: str | None = None
    locations: Sequence[str] = ()
    work_modes: Sequence[str] = ()
    eligibility: Sequence[dict[str, Any]] = ()
    constraints: Sequence[str] = ()


class Hard(TypedDict):
    name: Literal["eligibility", "availability", "deadline"]
    status: Status
    reason: str


class Component(TypedDict):
    name: str
    weight: int
    score: float | None
    reason: str
    evidence_ids: list[str]


class RequirementState(TypedDict):
    requirement_id: str
    state: State
    evidence_ids: list[str]


class Result(TypedDict):
    hard: list[Hard]
    components: list[Component]
    fit: int | None
    confidence: int
    requirements: list[RequirementState]
    recommendation: Recommendation
    reasons: list[str]
    closing_step: str | None


def is_stale(
    checked_at: datetime | None, closes_on: date | None, now: datetime, today: date
) -> bool:
    return bool(
        (checked_at and now - checked_at > STALE_AFTER)
        or (closes_on and closes_on < today)
    )


# Hard constraints

REGIONS = {
    "us": ("us", "u.s.", "usa", "united states"),
    "uk": ("uk", "u.k.", "united kingdom"),
    "eu": ("eu", "european union"),
}


# Only these wordings are understood. Everything else is quoted to the owner: a
# list of exclusions would always miss one ("anywhere but India").
POSITIVE = (
    r"(?:(?:applicants |candidates |you )?must be )?"
    r"(?:(?:open to|based in|located in|authori[sz]ed to work in|candidates in"
    r"|open to candidates in) )?(?:the )?(?P<regions>{one}(?:{join}{one})*)(?: only)?"
)
JOIN = r"(?:,? (?:or|and) (?:the )?|, |/)"
MODE = r"remote|hybrid|on-?site"
PLACE = r"[A-ZÀ-Þ][\w'’.-]*(?: [A-ZÀ-Þ][\w'’.-]*){0,2}"


def _spellings(item: dict[str, Any]) -> tuple[str, ...]:
    name = " ".join(item["region"].lower().split())
    return next((v for v in REGIONS.values() if name in v), (name,))


def _regions(
    text: str, eligibility: Sequence[dict[str, Any]], is_place: bool
) -> list[dict]:
    """The regions a clear statement names, or nothing if it is not clear."""
    flat = " ".join(text.split())
    known = {s: item for item in eligibility for s in _spellings(item)}
    if is_place:
        # "Berlin, Germany (hybrid)": at most one place, then regions and modes.
        flat = re.sub(rf"(?i)[ ,-]*\(?\b(?:{MODE})\b\)?[ ,:-]*", " ", flat).strip()
        head, comma, rest = flat.partition(", ")
        if comma and head.lower() not in known and re.fullmatch(PLACE, head):
            if NOT_PLACES & set(head.lower().split()):
                return []
            flat = rest
    one = (
        "(?:"
        + "|".join(re.escape(s) for s in sorted(known, key=len, reverse=True))
        + ")"
    )
    pattern = POSITIVE.replace("{one}", one).replace("{join}", JOIN)
    found = re.fullmatch(pattern, flat.rstrip(".! "), re.IGNORECASE) or re.fullmatch(
        pattern, flat, re.IGNORECASE
    )
    if not found:
        return []
    names = re.findall(rf"(?<!\w){one}(?!\w)", found["regions"], re.IGNORECASE)
    result: list[dict] = []
    for name in names:
        if known[name.lower()] not in result:
            result.append(known[name.lower()])
    return result


# Capitalised words that do not belong to the name of a town.
NOT_PLACES = {
    "anywhere",
    "everywhere",
    "worldwide",
    "not",
    "no",
    "except",
    "excluding",
    "excludes",
    "outside",
    "hiring",
    "closed",
    "paused",
    "all",
    "any",
    "but",
    "never",
    "non",
    "without",
    "unavailable",
    "restricted",
}


def eligibility(job: Job, profile: Profile) -> Hard:
    def result(status: Status, reason: str) -> Hard:
        return {"name": "eligibility", "status": status, "reason": reason}

    if not profile.eligibility:
        return result("unknown", "Your work eligibility is not filled in.")
    if not (job.location or job.eligibility_note):
        return result("unknown", "The listing gives no location or eligibility rule.")
    # A stated rule is more specific than the office, so it is never skipped.
    text = job.eligibility_note or job.location or ""
    found = _regions(text, profile.eligibility, not job.eligibility_note)
    if not found:
        quote = " ".join(text.split())[:200]
        return result("unknown", f'Compare this with your profile yourself: "{quote}"')
    names = ", ".join(i["region"] for i in found)
    states = {i["status"] for i in found}
    if states == {"yes"}:
        return result("ok", f"Your profile says you can work in {names}.")
    if states == {"no"}:
        return result("fail", f"Your profile says you cannot work in {names}.")
    return result("unknown", f"Eligibility is not settled for: {names}.")


def availability(job: Job, now: datetime) -> Hard:
    def result(status: Status, reason: str) -> Hard:
        return {"name": "availability", "status": status, "reason": reason}

    if job.availability == "closed":
        return result("fail", "You recorded this listing as closed.")
    if job.availability != "open" or not job.checked_at:
        return result("unknown", "Nobody has checked that this listing is open.")
    day = job.checked_at.date().isoformat()
    if now - job.checked_at > STALE_AFTER:
        return result("unknown", f"Last checked on {day}, over 14 days ago.")
    return result("ok", f"You checked it was open on {day}.")


def deadline(job: Job, open_now: bool, today: date) -> Hard:
    def result(status: Status, reason: str) -> Hard:
        return {"name": "deadline", "status": status, "reason": reason}

    if job.closes_on:
        if job.closes_on < today:
            return result("fail", f"The deadline was {job.closes_on.isoformat()}.")
        return result("ok", f"Open until {job.closes_on.isoformat()}.")
    if open_now:
        return result("ok", "No deadline is listed and you checked that it is open.")
    return result("unknown", "No deadline is listed.")


# Requirements

RANK: dict[State, int] = {"gap": 0, "unknown": 1, "claimed": 2, "evidence": 3}
BY_LEVEL: dict[str, State] = {
    "evidenced": "evidence",
    "claimed": "claimed",
    "unverified": "unknown",
}


@dataclass(frozen=True)
class Assessed:
    requirement: Requirement
    state: State
    evidence_ids: list[str] = field(default_factory=list)
    # Term -> state, for every skill the text names.
    terms: dict[str, State] = field(default_factory=dict)


def assess(
    requirements: Sequence[Requirement], skills: Sequence[Skill]
) -> list[Assessed]:
    """A term the owner never listed is a gap, but only once they listed any skill.
    A listed skill with nothing behind it is unknown, and so is unrecognised text."""
    by_id = {s.id: s for s in skills}
    by_name = {canonical(s.name).lower(): s for s in skills}
    # "Go" is too short to find safely, "Golang" is not. They are one skill.
    for one, other in (("go", "golang"), ("golang", "go")):
        if one in by_name:
            by_name.setdefault(other, by_name[one])
    names = [s.name for s in skills]
    result = []
    for r in requirements:
        linked = by_id.get(r.skill_id or "")
        groups = [[canonical(linked.name)]] if linked else alternatives(r.text, names)
        states: dict[str, State] = {}
        ids: list[str] = []
        for term in dict.fromkeys(t for g in groups for t in g):
            skill = linked or by_name.get(term.lower())
            if skill:
                states[term] = BY_LEVEL[skill.level]
                ids += [i for i in skill.evidence_ids if i not in ids]
            else:
                clear = skills and term not in UNCLEAR
                states[term] = "gap" if clear else "unknown"
        # The best of each group of alternatives, then the weakest group.
        best = [max((states[t] for t in g), key=RANK.__getitem__) for g in groups]
        state = min(best, key=RANK.__getitem__) if best else "unknown"
        result.append(Assessed(r, state, ids, states))
    return result


# Components. Each returns (score or None, reason).

Scored = tuple[float | None, str]
LADDER = {
    "intern": 0,
    "internship": 0,
    "entry": 1,
    "graduate": 1,
    "junior": 1,
    "associate": 1,
    "mid": 2,
    "mid-level": 2,
    "senior": 3,
    "staff": 4,
    "lead": 4,
    "principal": 5,
}


def seniority_level(text: str | None) -> int | None:
    """None when no level is named, or when several different ones are."""
    words = re.findall(r"[a-z-]+", (text or "").lower())
    levels = {LADDER[w] for w in words if w in LADDER}
    return levels.pop() if len(levels) == 1 else None


def _skills(assessed: Sequence[Assessed]) -> Scored:
    value = {"evidence": 1.0, "claimed": 0.5, "gap": 0.0}

    def size(a: Assessed) -> int:
        return 2 if a.requirement.kind == "required" else 1

    if not assessed:
        return None, "The listing has no requirements to compare."
    known = [a for a in assessed if a.state != "unknown"]
    total, weight = sum(map(size, assessed)), sum(map(size, known))
    if weight * 2 < total:
        return (
            None,
            f"Only {len(known)} of {len(assessed)} requirements can be judged from your skills.",
        )
    count = {
        s: sum(a.state == s for a in assessed) for s in ("evidence", "claimed", "gap")
    }
    reason = (
        f"{count['evidence']} of {len(assessed)} requirements have confirmed evidence, "
        f"{count['claimed']} are only claimed, {count['gap']} are gaps."
    )
    return sum(size(a) * value[a.state] for a in known) / weight, reason


def _scope(job: Job, profile: Profile) -> Scored:
    wanted, offered = seniority_level(profile.seniority), seniority_level(job.seniority)
    if wanted is None:
        return None, "Your profile does not name one clear level."
    if offered is None:
        return None, "The listing does not name one clear level."
    distance = abs(wanted - offered)
    words = ("The level matches yours.", "One level away from yours.")
    reason = words[distance] if distance < 2 else f"{distance} levels away from yours."
    return max(0.0, 1 - distance / 2), reason


def _location(job: Job, profile: Profile) -> Scored:
    if not profile.work_modes:
        return None, "Your preferred work modes are not filled in."
    if not job.work_mode:
        return None, "The listing does not say remote, hybrid or on site."
    if job.work_mode not in profile.work_modes:
        return 0.0, f"You did not choose {job.work_mode} work."
    if job.work_mode == "remote":
        return 1.0, "Remote, which you prefer."
    if not (job.location and profile.locations):
        return None, "The place of work cannot be compared with your locations."
    place = job.location.lower()
    if any(
        re.search(rf"(?<!\w){re.escape(x.strip().lower())}(?!\w)", place)
        for x in profile.locations
        if x.strip()
    ):
        return 1.0, f"{job.work_mode.capitalize()} in {job.location}, on your list."
    return 0.0, f"{job.location} is not one of your locations."


def _learning(assessed: Sequence[Assessed], skills: Sequence[Skill]) -> Scored:
    building = {canonical(s.name) for s in skills if s.level != "evidenced"}
    if not building:
        return None, "You list no skill that is still being built."
    if not any(a.terms for a in assessed):
        return None, "The listing names no skill we recognise."
    used = sorted({t for a in assessed for t in a.terms if t in building})
    if not used:
        return 0.0, "It uses none of the skills you are building."
    return min(1.0, len(used) / 2), "Practises skills you are building: " + ", ".join(
        used[:4]
    )


GENERIC = {"engineer", "scientist", "developer", "researcher", "manager", "analyst"}


def _preference(job: Job, profile: Profile) -> Scored:
    def words(text: str) -> set[str]:
        text = re.sub(r"(?i)\bmachine learning\b", "ml", text)
        return set(re.findall(r"[a-z+#]+", text.lower())) - set(LADDER)

    roles = [r for r in profile.target_roles if words(r)]
    if not roles:
        return None, "You have not named a target role."
    title = words(job.title)
    for role in roles:
        if words(role) <= title:
            return 1.0, f"The title matches your target role {role}."
    for role in roles:
        if (words(role) & title) - GENERIC:
            return 0.5, f"The title is close to your target role {role}."
    return 0.0, "The title matches none of your target roles."


# Decision


def recommend(hard: Sequence[Hard], fit: int | None, confidence: int) -> Recommendation:
    """The order is fixed by the API contract (v2.1)."""
    if any(h["status"] == "fail" for h in hard):
        return "skip"
    if fit is None or confidence < 60:
        return "investigate"
    if fit >= 70:
        # An open question about a hard constraint caps the advice.
        unknown = any(h["status"] == "unknown" for h in hard)
        return "investigate" if unknown else "apply"
    return "stretch" if fit >= 45 else "skip"


def closing_step(assessed: Sequence[Assessed], components: Sequence[Component]) -> str:
    """One thing to do, for the most important requirement that is not proven."""
    order: list[tuple[State, str]] = [
        ("gap", "Build and save one small piece of work that shows {}."),
        ("claimed", "Add evidence for {} and confirm it."),
        ("unknown", "Add evidence for {} and confirm it."),
    ]
    ranked = sorted(assessed, key=lambda a: a.requirement.kind != "required")
    for state, step in order:
        for a in ranked:
            term = next((t for t, s in a.terms.items() if s == state), None)
            if a.state == state and term:
                return step.format(term)
    missing = next((c for c in components if c["score"] is None), None)
    if missing:
        return f"Fill in what is missing for {missing['name']}: {missing['reason']}"
    weakest = min(components, key=lambda c: c["score"] or 0)
    return f"Decide whether you accept this: {weakest['reason']}"


def match(
    job: Job,
    profile: Profile,
    skills: Sequence[Skill],
    weights: dict[str, int],
    now: datetime,
    today: date,
) -> Result:
    assessed = assess(job.requirements, skills)
    open_check = availability(job, now)
    hard = [
        eligibility(job, profile),
        open_check,
        deadline(job, open_check["status"] == "ok", today),
    ]
    scored: dict[str, Scored] = {
        "skills": _skills(assessed),
        "scope": _scope(job, profile),
        "location": _location(job, profile),
        "learning": _learning(assessed, skills),
        "preference": _preference(job, profile),
    }
    proof = list(dict.fromkeys(i for a in assessed for i in a.evidence_ids))
    components: list[Component] = [
        {
            "name": name,
            "weight": weights[name],
            "score": None if score is None else round(score, 3),
            "reason": reason,
            "evidence_ids": proof if name == "skills" and score is not None else [],
        }
        for name, (score, reason) in scored.items()
    ]
    known = [(weights[n], s) for n, (s, _) in scored.items() if s is not None]
    confidence = sum(w for w, _ in known)
    fit = round(100 * sum(w * s for w, s in known) / confidence) if confidence else None
    decision = recommend(hard, fit, confidence)
    reasons = [h["reason"] for h in hard if h["status"] != "ok"]
    reasons += [
        c["reason"]
        for c in sorted(components, key=lambda c: -c["weight"])
        if c["weight"]
    ]
    years = max((r.years or 0 for r in job.requirements), default=0)
    if years:
        reasons.append(
            f"Asks for {years}+ years. ATLAS does not judge years of experience."
        )
    if profile.constraints:
        reasons.append("Your own constraints are not checked. Compare them yourself.")
    return {
        "hard": hard,
        "components": components,
        "fit": fit,
        "confidence": confidence,
        "requirements": [
            {
                "requirement_id": a.requirement.id,
                "state": a.state,
                "evidence_ids": a.evidence_ids,
            }
            for a in assessed
        ],
        "recommendation": decision,
        "reasons": reasons,
        "closing_step": closing_step(assessed, components)
        if decision == "stretch"
        else None,
    }


class Gap(TypedDict):
    skill: str
    jobs: int
    required: int
    state: State
    job_ids: list[str]


def gaps(
    jobs: Sequence[tuple[str, Sequence[Requirement]]], skills: Sequence[Skill]
) -> list[Gap]:
    """Skills that saved jobs ask for and the owner cannot prove yet."""
    found: dict[str, Gap] = {}
    for job_id, requirements in jobs:
        required = set()
        for a in assess(requirements, skills):
            for term, state in a.terms.items():
                if state == "evidence":
                    continue
                gap = found.setdefault(
                    term,
                    {
                        "skill": term,
                        "jobs": 0,
                        "required": 0,
                        "state": state,
                        "job_ids": [],
                    },
                )
                if job_id not in gap["job_ids"][-1:]:
                    gap["job_ids"].append(job_id)
                    gap["jobs"] += 1
                if a.requirement.kind == "required" and term not in required:
                    required.add(term)
                    gap["required"] += 1
    return sorted(
        found.values(), key=lambda g: (-g["required"], -g["jobs"], g["skill"].lower())
    )
