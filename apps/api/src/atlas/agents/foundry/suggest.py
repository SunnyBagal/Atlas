"""Profile-selected proposals. Decisions reuse the same validation as direct edits."""

from uuid import UUID, uuid4

from fastapi import APIRouter
from pydantic import ValidationError

from atlas.core.assist import guard
from atlas.core.auth import Once
from atlas.core.db import DB, Page, conflict, encode, engine, execute, one
from atlas.core.jobs import enqueue, event
from atlas.core.models import ListPage

from . import assist, context, products, work
from . import models as m
from . import store as s

router = APIRouter()
SELECT = """select s.id,s.product_id,s.part,s.items,s.created_at,r.provider,r.model,r.is_mock,
coalesce(cast(s.basis->>'dropped' as integer),0) dropped,
case when r.status='cancelled' then 'The suggestion was cancelled.'
when r.status='failed' then coalesce(s.basis->>'failure','The provider could not complete this suggestion.') end reason,
case when r.status='succeeded' then 'ready' when r.status in ('cancelled','failed') then 'failed' else 'generating' end status
from build.suggestions s join core.runs r on r.id=s.run_id"""


def propose(part: str, brief: s.Row) -> list[s.Row]:
    result = []

    def add(after: s.Row, reason: str) -> None:
        result.append(
            {"id": str(uuid4()), "after": after, "reason": reason, "decision": None}
        )

    if part == "brief":
        for field, value, reason in (
            (
                "problem",
                "The first user needs one repeatable way to complete the core task.",
                "Narrow the problem to a single workflow.",
            ),
            (
                "audience",
                "One pilot user who does the task manually today.",
                "Test with a user who knows the current workaround.",
            ),
            (
                "measure",
                "Complete one end-to-end task without assistance.",
                "Use an observable stopping point.",
            ),
        ):
            if not brief[field]:
                add({"field": field, "value": value}, reason)
        if not result:
            add(
                {
                    "field": "decision_reason",
                    "value": "Revisit after one observed trial with a pilot user.",
                },
                "Make the decision reversible.",
            )
    elif part == "slices":
        for kind, title, outcome, stop in (
            (
                "slice",
                "First complete workflow",
                "Complete one task with local sample data.",
                "A pilot user can repeat it without help.",
            ),
            (
                "prototype",
                "Check the riskiest assumption",
                "Try one uncertain interaction with a disposable prototype.",
                "Stop if the interaction cannot be explained.",
            ),
            (
                "later",
                "Additional workflows",
                "Support a second use case.",
                "Wait for evidence from the first slice.",
            ),
        ):
            add(
                {
                    "kind": kind,
                    "title": title,
                    "outcome": outcome,
                    "stop_condition": stop,
                },
                "Keep each outcome independently testable.",
            )
    elif part == "architecture":
        client, store = str(uuid4()), str(uuid4())
        for id, name, kind, trust, x, purpose in (
            (
                client,
                "Local interface",
                "client",
                "owner",
                80,
                "Collect input and show results.",
            ),
            (
                store,
                "Local records",
                "store",
                "app",
                400,
                "Store only the current workflow.",
            ),
        ):
            add(
                {
                    "node": {
                        "id": id,
                        "name": name,
                        "kind": kind,
                        "trust": trust,
                        "x": x,
                        "y": 120,
                        "purpose": purpose,
                        "data_contract": "A record ID and the current user-entered value.",
                    }
                },
                "Keep the first workflow local.",
            )
        add(
            {
                "edge": {
                    "id": str(uuid4()),
                    "from": client,
                    "to": store,
                    "label": "Save record",
                    "data": "ID and value",
                    "direction": "one",
                }
            },
            "Describe data crossing the application boundary.",
        )
    else:
        for option, description in (
            (
                "build",
                "Build a local slice if existing tools cannot meet the privacy constraint.",
            ),
            (
                "reuse",
                "Try the existing workaround with one template before adding maintenance costs.",
            ),
            ("defer", "Defer implementation until a pilot user confirms the problem."),
        ):
            add(
                {"option": option, "text": description},
                "Compare the cost of learning with the cost of implementation.",
            )
    return result


@router.get("/products/{id}/suggestions", response_model=ListPage[m.BuildSuggestion])
async def suggestions(id: UUID, db: DB, page: Page):
    return await page.query(
        db, SELECT + " where s.product_id=:p order by s.created_at desc,s.id", p=id
    )


@router.get("/suggestions/{id}", response_model=m.BuildSuggestion)
async def suggestion(id: UUID, db: DB):
    return await one(db, SELECT + " where s.id=:i", i=id)


@router.post(
    "/products/{id}/suggest", response_model=m.BuildGeneration, status_code=202
)
async def start(id: UUID, body: m.BuildSuggest, db: DB, once: Once):
    if once.cached:
        return once.cached
    await s.record(db, "products", id, True)
    sid = uuid4()
    profile, timeout = await assist.choose(db)
    run = await enqueue(
        db,
        "foundry",
        "build_suggest",
        "Project suggestion",
        {"suggestion_id": sid, "profile": profile},
        timeout=timeout,
        profile=profile,
    )
    basis = await s.brief(db, id)
    await s.insert(
        db,
        "suggestions",
        {
            "id": sid,
            "product_id": id,
            "run_id": run["id"],
            "basis": basis,
            "items": [],
            "part": body.part,
        },
    )
    return await once.save({"suggestion": await suggestion(sid, db), "run": run})


async def publish(
    db, job, sid: UUID, items: list[s.Row], dropped: int, failure: str | None = None
):
    data = await s.record(db, "suggestions", sid, True)
    if not await s.current_run(db, job["run_id"], data["run_id"]):
        raise ValueError("Suggestion superseded")
    basis = data["basis"] | {"dropped": dropped, "failure": failure}
    if data["items"]:
        # Retrying a completed proposal preserves every previous vote.
        await s.insert(
            db,
            "suggestions",
            {
                "product_id": data["product_id"],
                "part": data["part"],
                "basis": basis,
                "items": items,
                "run_id": job["run_id"],
            },
        )
    else:
        await execute(
            db,
            "update build.suggestions set run_id=:run,items=:items,basis=:basis where id=:i",
            run=job["run_id"],
            items=encode(items),
            basis=encode(basis),
            i=sid,
        )


async def perform(job):
    sid = UUID(job["payload"]["suggestion_id"])
    async with engine.connect() as db:
        # Pre-profile jobs were explicitly mock. Never fall back on a missing real profile.
        run = await one(
            db, "select is_mock from core.runs where id=:r", r=job["run_id"]
        )
        mock = run["is_mock"]
        data = await s.record(db, "suggestions", sid)
        part = data["part"]
        brief = data["basis"]["body"]
        model_input = (
            {} if mock else await context.suggestion_data(db, data["product_id"], brief)
        )
    try:
        if mock:
            template = {
                "items": [
                    {"after": v["after"], "reason": v["reason"]}
                    for v in propose(part, brief)
                ]
            }
            items, dropped, repeated = assist.validate(part, template, brief)
            if not items and repeated:
                raise assist.Failure(assist.NOTHING_NEW, dropped)
            if not items:
                raise assist.Failure(
                    "No mock suggestions apply to the unlocked fields.", dropped
                )
        else:
            items, dropped, repeated = await assist.ask(
                job,
                part,
                model_input,
                lambda reply: assist.validate(part, reply, brief),
            )
    except assist.Failure as exc:
        # The worker owns terminal status. Record only our fixed reason and count
        # while this lease is valid, never text from a provider exception.
        async with engine.begin() as db:
            await guard(db, job)
            await publish(db, job, sid, [], exc.dropped, str(exc))
            await event(db, job["run_id"], "step", label=str(exc), state="failed")
        raise

    async def commit(db):
        await publish(db, job, sid, items, dropped)
        prefix = "Mock provider" if mock else "Model"
        return {
            "summary": f"{prefix} proposed {len(items)} items for owner review. Dropped {dropped} invalid proposals."
            + (f" Left out {repeated} already in the brief." if repeated else "")
        }

    return commit


async def apply_one(db, product: s.Row, data: s.Row, after: s.Row):
    pid = product["id"]
    if data["part"] == "slices":
        await work.save_milestone(
            db, product, m.BuildMilestoneInput.model_validate(after)
        )
    elif data["part"] == "architecture":
        diagram = await s.diagram(db, pid)
        if "edge" in after:
            edge = after["edge"]
            if {edge["from"], edge["to"]} - {n["id"] for n in diagram["nodes"]}:
                conflict("Accept both components first.", "node_missing")
            diagram["edges"].append(edge)
        else:
            diagram["nodes"].append(after["node"])
        await products.replace(db, pid, m.BuildDiagram.model_validate(diagram))
    else:
        edits = (
            {after["field"]: after["value"]}
            if "field" in after
            else {"decision": after["option"], "decision_reason": after["text"]}
        )
        current = await s.brief(db, pid)
        await products.revise(
            db,
            pid,
            m.BuildBriefWrite.model_validate(edits | {"version": current["version"]}),
            data["basis"]["body"],
        )


@router.post("/suggestions/{id}/items/{item_id}", response_model=m.BuildSuggestion)
async def vote(id: UUID, item_id: UUID, body: m.BuildVote, db: DB, once: Once):
    if once.cached:
        return once.cached
    product = await s.owner(db, "suggestions", id)
    data = await s.record(db, "suggestions", id, True)
    if (await suggestion(id, db))["status"] != "ready":
        conflict("Suggestion unavailable.")
    item = next((i for i in data["items"] if i["id"] == str(item_id)), None)
    if not item:
        s.invalid("Unknown suggestion item.", status=404)
    if item["decision"]:
        conflict("Item already decided.")
    if body.decision == "accept":
        try:
            await apply_one(db, product, data, item["after"])
        except ValidationError:
            s.invalid("Proposal cannot be applied.")
    item["decision"] = body.decision
    await execute(
        db,
        "update build.suggestions set items=:items where id=:i",
        items=encode(data["items"]),
        i=id,
    )
    await s.log(db, body.decision, "suggestion", id)
    return await once.save(await suggestion(id, db))
