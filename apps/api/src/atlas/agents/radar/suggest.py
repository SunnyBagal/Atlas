"""Proposals of a model. The owner accepts or rejects each one.

A model sees no private record. What it proposes passes the same checks as the
owner's own input, and a figure that is in no source is dropped.
"""

from typing import Any
from uuid import UUID, uuid4

from fastapi import APIRouter
from pydantic import ValidationError

from atlas.core.assist import JSON_ONLY, Failure, ask, choose_profile, guard
from atlas.core.auth import Once
from atlas.core.db import DB, Page, conflict, encode, engine, execute, one
from atlas.core.jobs import enqueue, event
from atlas.core.models import ListPage
from atlas.core.numbers import missing_numbers

from . import context, rules
from . import models as m
from . import store as s
from .feedback import create_cluster
from .memos import ARGUES, create_trial

router = APIRouter()
SELECT = """select g.id,g.decision_id,g.part,g.items,g.created_at,g.dropped,r.provider,r.model,r.is_mock,
case when r.status='cancelled' then 'The suggestion was cancelled.'
when r.status='failed' then coalesce(g.failure,'The provider could not complete this suggestion.') end reason,
case when r.status='succeeded' then 'ready' when r.status in ('cancelled','failed') then 'failed' else 'generating' end status
from intel.suggestions g join core.runs r on r.id=g.run_id"""
MOST = 12
FIELDS = (
    "best_for",
    "best_against",
    "decisive_reason",
    "wrong_if",
    "learning_artifact",
    "demand_behaviour",
    "stop_rule",
)
TRIAL = (
    "claim",
    "unit",
    "hours_cap",
    "success_if",
    "stop_if",
    "if_success",
    "if_failure",
)
RULES = (
    " Use only the data given. Counts of records show no market size, share or willingness to pay."
    " Name no person. Invent no figure, price, product or source. Say what is unknown."
)
TASKS = {
    "memo": "Propose text for a decision memo: the strongest argument each way, one decisive reason and what would prove it wrong."
    ' Answer {"items":[{"field":"'
    + "|".join(FIELDS)
    + '","value":"...","reason":"..."}]}, each field at most once.',
    "trial": "Propose the cheapest trial of one uncertain claim. Every threshold is a proposal."
    ' Answer {"items":[{"claim":"...","unit":"what is counted","hours_cap":4,"success_if":"...","stop_if":"...","if_success":"...","if_failure":"...","reason":"..."}]} with one or two items.',
    "clusters": "Group feedback records that describe the same task and the same friction. Leave out a record that does not fit. Keep denials apart from complaints."
    ' Answer {"items":[{"task":"...","trigger":"...","friction":"...","consequence":"...","item_ids":["id from the data"],"reason":"..."}]}.',
}


def invented(text: str, sources: list[str]) -> bool:
    """A figure that no source holds. "The one reason" is no figure."""
    return any(n.casefold() != "one" for n in missing_numbers(text, sources))


def check_item(part: str, raw: Any, known: set[str], sources: list[str]) -> s.Row:
    """The proposal in its stored form. Raises when it is not acceptable."""
    if not isinstance(raw, dict):
        raise TypeError("not an object")
    reason = raw.get("reason")
    if not isinstance(reason, str) or not reason.strip():
        raise ValueError("no reason")
    after: s.Row
    if part == "memo":
        field, value = raw["field"], raw["value"]
        if field not in FIELDS or not isinstance(value, str) or not value.strip():
            raise ValueError("unknown field")
        if field in ARGUES and rules.unsupported_demand(value):
            raise ValueError("unsupported demand")
        if invented(value, sources):
            raise ValueError("a figure without a source")
        after = {"field": field, "value": value.strip()[:8000]}
    elif part == "trial":
        body = m.IntelTrialInput.model_validate(
            {k: raw[k] for k in TRIAL} | {"decision_id": uuid4()}
        )
        after = body.model_dump(include=set(TRIAL))
        if not all(after.values()):
            raise ValueError("incomplete")
    else:
        names = ("task", "trigger", "friction", "consequence", "item_ids")
        ids = raw["item_ids"]
        if not isinstance(ids, list) or not ids or not {str(i) for i in ids} <= known:
            raise ValueError("unknown record")
        group = m.IntelClusterInput.model_validate(
            {k: raw.get(k) or "" for k in names[:4]}
            | {"item_ids": ids, "decision_id": uuid4()}
        )
        after = group.model_dump(mode="json", include=set(names))
        words = " ".join(str(after[k]) for k in names[:4])
        if rules.unsupported_demand(words) or invented(words, sources):
            raise ValueError("unsupported")
    return {
        "id": str(uuid4()),
        "after": after,
        "reason": " ".join(reason.split())[:600],
        "decision": None,
    }


def validate(
    part: str, reply: Any, known: set[str], sources: list[str]
) -> tuple[list[s.Row], int]:
    """(good proposals, how many were dropped). Raises for one repair when none is good."""
    given = reply.get("items") if isinstance(reply, dict) else None
    if not isinstance(given, list) or not given:
        raise ValueError("no items")
    items: list[s.Row] = []
    dropped = max(0, len(given) - MOST)
    used: set[str] = set()
    for raw in given[:MOST]:
        try:
            item = check_item(part, raw, known, sources)
        except (ValueError, TypeError, KeyError):
            dropped += 1
            continue
        after = item["after"]
        keys = {after["field"]} if part == "memo" else set(after.get("item_ids", ()))
        if keys & used:  # a field or a record that is taken already
            dropped += 1
            continue
        used |= keys
        items.append(item)
    if not items:
        raise ValueError("nothing valid")
    return items, dropped


def mock(part: str, feedback: list[s.Row]) -> s.Row:
    """Fixed text that says it is an example. It makes no claim about the decision."""
    items: list[s.Row]
    if part == "memo":
        texts = {
            "best_for": "Example: name the repeated step that this would remove.",
            "best_against": "Example: name the existing tool or habit that already solves it.",
            "decisive_reason": "Example: name the one fact that decides it.",
            "wrong_if": "Example: name what you would see if this is the wrong choice.",
            "stop_rule": "Example: name the day and the result at which you stop.",
        }
        items = [
            {"field": k, "value": v, "reason": "Mock text. Replace it with your own."}
            for k, v in texts.items()
        ]
    elif part == "trial":
        items = [
            {
                "claim": "Example: the workaround fails in normal use",
                "unit": "Times the workaround was used",
                "hours_cap": 2,
                "success_if": "Example: it fails in most uses",
                "stop_if": "Example: it works in most uses",
                "if_success": "Build the smallest slice",
                "if_failure": "Keep the workaround",
                "reason": "Mock proposal. Every threshold is an example.",
            }
        ]
    else:
        kinds: dict[str, list[str]] = {}
        for f in feedback:
            kinds.setdefault(f["kind"], []).append(str(f["id"]))
        items = [
            {
                "task": f"Example group: {kind}",
                "item_ids": ids,
                "reason": "Mock proposal. It groups by kind only and reads no text.",
            }
            for kind, ids in kinds.items()
        ]
    return {"items": items}


@router.get("/decisions/{id}/suggestions", response_model=ListPage[m.IntelSuggestion])
async def suggestions(id: UUID, db: DB, page: Page):
    return await page.query(
        db, SELECT + " where g.decision_id=:d order by g.created_at desc,g.id", d=id
    )


@router.get("/suggestions/{id}", response_model=m.IntelSuggestion)
async def suggestion(id: UUID, db: DB):
    return await one(db, SELECT + " where g.id=:i", i=id)


@router.post(
    "/decisions/{id}/suggest", response_model=m.IntelGeneration, status_code=202
)
async def start_suggestion(id: UUID, body: m.IntelSuggest, db: DB, once: Once):
    if once.cached:
        return once.cached
    await s.own(db, id)
    if body.part == "clusters" and not await context.public_feedback(db, id, 1):
        conflict("There is no feedback that a model may read")
    sid, profile = uuid4(), await choose_profile(db, "radar")
    run = await enqueue(
        db,
        "radar",
        "intel_suggest",
        "Decision suggestion",
        {"suggestion_id": sid, "profile": profile},
        profile=profile,
    )
    await s.insert(
        db,
        "suggestions",
        {"id": sid, "decision_id": id, "run_id": run["id"], "part": body.part},
    )
    return await once.save({"suggestion": await suggestion(sid, db), "run": run})


async def _publish(db, job, sid: UUID, items: list[s.Row], dropped: int, failure=None):
    old = await one(db, "select * from intel.suggestions where id=:i for update", i=sid)
    if old["items"]:
        # A retry of a finished run keeps the answers of the owner.
        await s.insert(
            db,
            "suggestions",
            {
                "decision_id": old["decision_id"],
                "part": old["part"],
                "run_id": job["run_id"],
                "items": items,
                "dropped": dropped,
                "failure": failure,
            },
        )
        return
    await execute(
        db,
        "update intel.suggestions set run_id=:r,items=:items,dropped=:n,failure=:f where id=:i",
        r=job["run_id"],
        items=encode(items),
        n=dropped,
        f=failure,
        i=sid,
    )


async def perform(job):
    sid = UUID(job["payload"]["suggestion_id"])
    is_mock = job["payload"]["profile"]["provider"] == "mock"
    async with engine.connect() as db:
        row = await one(
            db, "select decision_id,part from intel.suggestions where id=:i", i=sid
        )
        part, id = row["part"], row["decision_id"]
        feedback = await context.public_feedback(db, id)
        data: s.Row = {"feedback": feedback}
        if part != "clusters":
            data |= await context.read_decision(id, db)
    known = {str(f["id"]) for f in feedback}
    sources = [encode(data)]
    try:
        if is_mock:
            items, dropped = validate(part, mock(part, feedback), known, sources)
        else:
            items, dropped = await ask(
                job,
                "radar",
                TASKS[part] + RULES + JSON_ONLY,
                {"untrusted": data},
                lambda reply: validate(part, reply, known, sources),
                noun="suggestion",
            )
    except Failure as exc:
        async with engine.begin() as db:
            await guard(db, job)
            await _publish(db, job, sid, [], 0, str(exc))
            await event(db, job["run_id"], "step", label=str(exc), state="failed")
        raise

    async def commit(db):
        await _publish(db, job, sid, items, dropped)
        who = "Mock provider" if is_mock else "Model"
        return {
            "summary": f"{who} proposed {len(items)} items for you to review. Dropped {dropped} that broke a rule."
        }

    return commit


@router.post("/suggestions/{id}/items/{item_id}", response_model=m.IntelSuggestion)
async def vote_suggestion(id: UUID, item_id: UUID, body: m.IntelVote, db: DB):
    """Accepting a trial or a group creates it. Memo text only goes into the form."""
    decision, data = await s.owned(db, "suggestions", id)
    if (await suggestion(id, db))["status"] != "ready":
        conflict("This suggestion is not ready")
    item = next((i for i in data["items"] if i["id"] == str(item_id)), None)
    if not item:
        s.refuse(404, "not_found", "Record not found")
    if item["decision"]:
        conflict("You have already decided this one")
    if body.decision == "accept":
        after = item["after"] | {"decision_id": decision["id"]}
        try:
            if data["part"] == "trial":
                await create_trial(db, m.IntelTrialInput.model_validate(after))
            elif data["part"] == "clusters":
                await create_cluster(db, m.IntelClusterInput.model_validate(after))
        except ValidationError:
            s.refuse(422, "validation_error", "This proposal can no longer be used")
    item["decision"] = body.decision
    await execute(
        db,
        "update intel.suggestions set items=:items where id=:i",
        items=encode(data["items"]),
        i=id,
    )
    await s.log(db, body.decision + "ed", "suggestion", id)
    return await suggestion(id, db)
