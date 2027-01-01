"""Ideas for a better setup, each with a prediction that can turn out wrong.

A model may propose text for a proposal. It never touches a revision.
"""

from typing import Any
from uuid import UUID, uuid4

from fastapi import APIRouter

from atlas.core.assist import JSON_ONLY, Failure, ask, choose_profile, guard
from atlas.core.auth import Once
from atlas.core.db import DB, Page, check, conflict, encode, engine, execute, one, rows
from atlas.core.jobs import enqueue, event
from atlas.core.models import ListPage, Slug
from atlas.core.numbers import missing_numbers
from atlas.core.secrets import mask

from . import models as m
from . import revisions, runs
from . import setup as rules
from . import store as s

router = APIRouter()
SELECT = """select p.*,array(select run_id from architect.proposal_runs x where x.proposal_id=p.id order by x.position) failure_run_ids
from architect.proposals p"""
TEXTS = (
    "diagnosis",
    "change",
    "prediction",
    "competing_explanation",
    "evaluation_plan",
    "rollback",
)
FIELDS = (*TEXTS, "regression_cases")
DECISION = {"accepted": "change", "rejected": "keep"}
MOST = 10


def shown(p: s.Row) -> s.Row:
    return p | {"note": None if p["failure_run_ids"] else "No run shows this yet"}


async def read(db, id: UUID) -> s.Row:
    return shown(await one(db, SELECT + " where p.id=:i", i=id))


@router.get("/proposals", response_model=ListPage[m.ArchitectProposal])
async def proposals(db: DB, page: Page, agent: Slug | None = None):
    found = await page.query(
        db,
        SELECT + " where p.agent=coalesce(:a,p.agent) order by p.created_at desc,p.id",
        a=agent,
    )
    found["items"] = [shown(p) for p in found["items"]]
    return found


@router.get("/proposals/{id}", response_model=m.ArchitectProposal)
async def proposal(id: UUID, db: DB):
    return await read(db, id)


async def link_runs(db, id: UUID, agent: str, ids: list[UUID]) -> None:
    ids = list(dict.fromkeys(ids))
    found = await rows(
        db,
        "select id from core.runs where agent=:a and id=any(cast(:ids as uuid[]))",
        a=agent,
        ids=ids,
    )
    if len(found) != len(ids):
        s.refuse(422, "validation_error", "A run does not belong to this agent")
    await execute(db, "delete from architect.proposal_runs where proposal_id=:i", i=id)
    for position, run in enumerate(ids):
        await s.insert(
            db,
            "proposal_runs",
            {"proposal_id": id, "run_id": run, "position": position},
        )


async def check_revision(db, agent: str, id: UUID | None) -> None:
    if id and (await revisions.revision_row(db, id))["agent"] != agent:
        s.refuse(422, "validation_error", "This version belongs to another agent")


@router.post("/proposals", response_model=m.ArchitectProposal)
async def add_proposal(body: m.ArchitectProposalInput, db: DB, once: Once):
    if once.cached:
        return once.cached
    await check_revision(db, body.agent, body.revision_id)
    p = await s.insert(db, "proposals", body.model_dump(exclude={"failure_run_ids"}))
    await link_runs(db, p["id"], body.agent, body.failure_run_ids)
    await s.log(db, "created", "proposal", p["id"])
    return await once.save(await read(db, p["id"]))


async def open_row(db, id: UUID) -> s.Row:
    p = await one(db, "select * from architect.proposals where id=:i for update", i=id)
    if p["status"] in DECISION:
        conflict("This proposal was decided", "locked")
    return p


@router.patch("/proposals/{id}", response_model=m.ArchitectProposal)
async def edit_proposal(id: UUID, body: m.ArchitectProposalPatch, db: DB):
    p = await open_row(db, id)
    check(body.version, p["version"])
    data = body.model_dump(exclude_unset=True, exclude={"version", "failure_run_ids"})
    new = p | data
    if new["status"] == "tested" and not (new["result"] or "").strip():
        s.refuse(422, "validation_error", "Write down the result first")
    if new["status"] == "accepted" and not new["revision_id"]:
        s.refuse(422, "validation_error", "Link the version with the change first")
    if new["decision"] != DECISION.get(new["status"]):
        s.refuse(
            422,
            "validation_error",
            'An accepted proposal has the decision "change", a rejected one "keep"',
        )
    await check_revision(db, p["agent"], new["revision_id"])
    if "failure_run_ids" in body.model_fields_set:
        await link_runs(db, id, p["agent"], body.failure_run_ids)
    await s.update(db, "proposals", id, data | {"version": p["version"] + 1})
    await s.log(db, new["status"] if "status" in data else "updated", "proposal", id)
    return await read(db, id)


# Suggestions

SUGGESTION = """select g.id,g.proposal_id,g.items,g.dropped,g.created_at,r.provider,r.model,r.is_mock,
case when r.status='cancelled' then 'The suggestion was cancelled.'
when r.status='failed' then coalesce(g.failure,'The provider could not complete this suggestion.') end reason,
case when r.status='succeeded' then 'ready' when r.status in ('cancelled','failed') then 'failed' else 'generating' end status
from architect.suggestions g join core.runs r on r.id=g.run_id"""
TASK = (
    "You help the owner improve one of their agents. Propose text for a proposal about its setup."
    " Start from the recorded failure. Prefer the smallest change; to keep the current version is a good answer."
    " Name the strongest other explanation. Invent no figure, run or result. Without a linked run, say that no run shows this yet."
    ' Answer {"items":[{"field":"'
    + "|".join(FIELDS)
    + '","value":"text, or a list of short strings for regression_cases","reason":"..."}]}, each field at most once.'
)


async def facts(db, p: s.Row) -> s.Row:
    """What a model may see: no title, answer or note of a run and no case of LENS."""
    used = await s.active(db, p["agent"])
    data: s.Row = {
        "agent": p["agent"],
        "proposal": {k: mask(p[k])[:2000] for k in TEXTS}
        | {"regression_cases": [mask(c) for c in p["regression_cases"]][:20]},
        "runs": [brief(await runs.read(db, i)) for i in p["failure_run_ids"][:5]],
    }
    if used:
        setup = s.setup_of(used)
        data["setup_in_use"] = setup | {"prompt": mask(setup["prompt"])[:6000]}
    if p["revision_id"]:
        new = await revisions.revision_row(db, p["revision_id"])
        data["draft"] = revisions.changes(used, new) | {
            "prompt_changes": [
                {"kind": x.kind, "text": mask(x.text)[:1500]}
                for x in rules.prompt_diff(
                    used["prompt"] if used else "", new["prompt"]
                )
                if x.kind != "same"
            ][:20]
        }
    return data


def brief(t: s.Row) -> s.Row:
    """A trace in few words, for a model. The note of the owner stays out."""
    return {
        **{k: t["run"][k] for k in ("label", "status", "is_mock", "provider", "model")},
        "run_id": str(t["run"]["id"]),
        "calls": t["run"]["usage"]["calls"],
        "failure": t["failure"],
        "owner_label": t["label"] and t["label"]["failure"],
        "revision": t["revision_number"],
        "wall_ms": t["wall_ms"],
        "by_kind": t["by_kind"],
        "steps": [
            {k: getattr(x, k) for k in ("label", "kind", "start_ms", "end_ms", "state")}
            for x in t["spans"]
            if x.kind != "unknown"
        ][:30],
        "missing": t["missing"],
    }


def check_item(raw: Any, sources: list[str]) -> s.Row:
    if not isinstance(raw, dict):
        raise TypeError("not an object")
    field, value, reason = raw["field"], raw["value"], raw["reason"]
    if field not in FIELDS or not isinstance(reason, str) or not reason.strip():
        raise ValueError("unknown field or no reason")
    if field == "regression_cases":
        if not isinstance(value, list) or not 1 <= len(value) <= 20:
            raise ValueError("no list")
    elif not isinstance(value, str):
        raise TypeError("no text")
    good = m.ArchitectProposalFields.model_validate({field: value})
    value = getattr(good, field)
    words = value if isinstance(value, str) else " ".join(value)
    # "The one reason" is no figure.
    made_up = [n for n in missing_numbers(words, sources) if n.casefold() != "one"]
    if not words.strip() or made_up:
        raise ValueError("empty, or a figure without a source")
    return {
        "id": str(uuid4()),
        "after": {"field": field, "value": value},
        "reason": " ".join(reason.split())[:600],
        "decision": None,
    }


def validate(reply: Any, sources: list[str]) -> tuple[list[s.Row], int]:
    """(good items, how many were dropped). Raises when none is good."""
    given = reply.get("items") if isinstance(reply, dict) else None
    if not isinstance(given, list):
        raise TypeError("no items")
    items: list[s.Row] = []
    for raw in given[:MOST]:
        try:
            item = check_item(raw, sources)
        except (ValueError, TypeError, KeyError):
            continue
        if item["after"]["field"] not in {i["after"]["field"] for i in items}:
            items.append(item)
    if not items:
        raise ValueError("nothing valid")
    return items, len(given) - len(items)


def mock() -> s.Row:
    """Fixed text that says it is an example."""
    texts = {
        "competing_explanation": "Example: name what else could have caused the failure.",
        "prediction": "Example: say what the next runs will show if the change works.",
        "evaluation_plan": "Example: run the same saved cases with both versions and compare them in LENS.",
        "rollback": "Return to the version that is in use now, under Releases.",
    }
    reason = "Mock text. Replace it with your own."
    return {
        "items": [{"field": k, "value": v, "reason": reason} for k, v in texts.items()]
    }


@router.get(
    "/proposals/{id}/suggestions", response_model=ListPage[m.ArchitectSuggestion]
)
async def suggestions(id: UUID, db: DB, page: Page):
    return await page.query(
        db, SUGGESTION + " where g.proposal_id=:p order by g.created_at desc,g.id", p=id
    )


async def suggestion(db, id: UUID) -> s.Row:
    return await one(db, SUGGESTION + " where g.id=:i", i=id)


@router.post(
    "/proposals/{id}/suggest", response_model=m.ArchitectGeneration, status_code=202
)
async def suggest(id: UUID, db: DB, once: Once):
    if once.cached:
        return once.cached
    await open_row(db, id)
    sid, profile = uuid4(), await choose_profile(db, "loom")
    run = await enqueue(
        db,
        "loom",
        "loom_suggest",
        "Proposal suggestion",
        {"suggestion_id": sid, "profile": profile},
        profile=profile,
    )
    await s.insert(
        db, "suggestions", {"id": sid, "proposal_id": id, "run_id": run["id"]}
    )
    return await once.save({"suggestion": await suggestion(db, sid), "run": run})


async def publish(db, job, sid: UUID, items, dropped: int, failure=None) -> None:
    old = await one(
        db, "select * from architect.suggestions where id=:i for update", i=sid
    )
    data = {
        "run_id": job["run_id"],
        "items": items,
        "dropped": dropped,
        "failure": failure,
    }
    if old["items"]:
        # A retry of a finished run keeps the answers of the owner.
        await s.insert(db, "suggestions", data | {"proposal_id": old["proposal_id"]})
    else:
        await s.update(db, "suggestions", sid, data)


async def perform(job):
    sid = UUID(job["payload"]["suggestion_id"])
    is_mock = job["payload"]["profile"]["provider"] == "mock"
    async with engine.connect() as db:
        row = await one(
            db, "select proposal_id from architect.suggestions where id=:i", i=sid
        )
        data = await facts(db, await read(db, row["proposal_id"]))
    sources = [encode(data)]
    try:
        if is_mock:
            items, dropped = validate(mock(), sources)
        else:
            items, dropped = await ask(
                job,
                "loom",
                TASK + JSON_ONLY,
                {"untrusted": data},
                lambda reply: validate(reply, sources),
                noun="suggestion",
            )
    except Failure as exc:
        async with engine.begin() as db:
            await guard(db, job)
            await publish(db, job, sid, [], 0, str(exc))
            await event(db, job["run_id"], "step", label=str(exc), state="failed")
        raise

    async def commit(db):
        await publish(db, job, sid, items, dropped)
        who = "Mock provider" if is_mock else "Model"
        return {
            "summary": f"{who} proposed {len(items)} texts for you to review. Dropped {dropped} that broke a rule."
        }

    return commit


@router.post("/suggestions/{id}/items/{item_id}", response_model=m.ArchitectSuggestion)
async def vote(id: UUID, item_id: UUID, body: m.ArchitectVote, db: DB):
    """Accepting puts the text into the proposal. No setup changes."""
    found = await suggestion(db, id)
    p = await open_row(db, found["proposal_id"])
    if found["status"] != "ready":
        conflict("This suggestion is not ready")
    row = await one(
        db, "select items from architect.suggestions where id=:i for update", i=id
    )
    item = next((i for i in row["items"] if i["id"] == str(item_id)), None)
    if item is None:
        s.refuse(404, "not_found", "Record not found")
    if item["decision"]:
        conflict("You have already decided this one")
    if body.decision == "accept":
        after = item["after"]
        await s.update(
            db,
            "proposals",
            p["id"],
            {after["field"]: after["value"], "version": p["version"] + 1},
        )
    item["decision"] = body.decision
    await s.update(db, "suggestions", id, {"items": row["items"]})
    await s.log(db, body.decision + "ed", "suggestion", id)
    return await suggestion(db, id)
