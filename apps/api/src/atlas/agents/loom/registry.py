"""What each agent is today, and plans for how it could work. Plans change nothing."""

from datetime import timedelta
from uuid import UUID

from fastapi import APIRouter, Response

from atlas.core.auth import Once
from atlas.core.db import DB, Page, check, conflict, execute, first, now, one, rows
from atlas.core.models import ListPage, Slug
from atlas.core.settings import preferences

from . import graph, paths, runs
from . import models as m
from . import store as s

router = APIRouter()


async def manifest(db, agent: str) -> s.Row:
    from atlas.agents.manifests import manifest as in_code

    seeded = await s.registered(db, agent)
    used = await s.active(db, agent)
    setup = s.setup_of(used) if used else None
    names = set(setup["tools"]) if setup else {t["name"] for t in seeded["tools"]}
    budget = setup["budget"] if setup else seeded["budget"]
    counts = await one(
        db,
        f"""select count(*)::int runs_30d,(count(*) filter(where r.status='failed'))::int failed_30d,
    (count(*) filter(where r.is_mock))::int mock_30d,
    (count(*) filter(where r.status='succeeded' and {runs.FAILURE} is not null))::int failed_steps_30d
    from core.runs r where r.agent=:a and r.created_at>:since""",
        a=agent,
        since=now() - timedelta(days=30),
    )
    gaps = []

    def gap(kind, text):
        gaps.append({"kind": kind, "text": text})

    if seeded["status"] == "active":
        listed = {t["name"] for t in seeded["tools"]} & names
        missing = sorted({t["name"] for t in in_code(agent)["tools"]} - listed)
        if missing:
            gap(
                "tool_not_listed",
                f"The code has tools that are not in use: {', '.join(missing)}.",
            )
        if used:
            if not await first(
                db,
                "select id from architect.evaluations where revision_id=:i",
                i=used["id"],
            ):
                gap("no_evaluation", "The version in use was never evaluated.")
            newest = await one(
                db,
                "select max(version) v from core.prompt_versions where agent=:a",
                a=agent,
            )
            if newest["v"] != used["prompt_version"]:
                gap(
                    "prompt_changed",
                    "The prompt file changed after the version in use was made.",
                )
        if not counts["runs_30d"]:
            gap("no_runs", "It did not run in the last 30 days.")
        elif await first(
            db,
            """select r.id from core.runs r where r.agent=:a and r.status in ('succeeded','failed','cancelled')
        and not exists(select 1 from architect.spans x where x.run_id=r.id) limit 1""",
            a=agent,
        ):
            gap("no_spans", "Older runs did not record their steps.")
    return {
        "agent": agent,
        "title": seeded["title"],
        "status": seeded["status"],
        "purpose": seeded["description"],
        "active": s.ref(used) if used else None,
        "prompt_version": used["prompt_version"] if used else None,
        "model_profile": setup["model_profile"] if setup else seeded["model_profile"],
        "tools": [t | {"enabled": t["name"] in names} for t in seeded["tools"]],
        "budget": budget,
        "budget_limits": m.LIMITS,
        "effective_max_calls": min(
            budget["max_calls"], (await preferences(db))["max_calls_per_run"]
        ),
        "applies_to": paths.applies_to(agent),
        "jobs": ["chat", *paths.jobs_of(agent)],
        "contexts": paths.contexts_of(agent),
        "sends_to": paths.SENDS[agent],
        "gaps": gaps,
        **counts,
    }


@router.get("/manifests", response_model=m.ArchitectManifests)
async def manifests(db: DB):
    found = await rows(db, "select slug from core.agents order by created_at,slug")
    return {"items": [await manifest(db, r["slug"]) for r in found]}


@router.get("/manifests/{agent}", response_model=m.ArchitectManifest)
async def one_manifest(agent: Slug, db: DB):
    return await manifest(db, agent)


# Plans


async def allowed(db, agent: str | None) -> tuple[set[str], set[str]]:
    """(tools, destinations) of the code. Without an agent, those of all of them."""
    agents = [agent] if agent else list(paths.SENDS)
    tools, to = set(), set()
    for slug in agents:
        tools |= {t["name"] for t in (await s.registered(db, slug))["tools"]}
        to |= set(paths.SENDS[slug])
    return tools, to


async def checked(db, plan: m.ArchitectGraph) -> m.ArchitectValidation:
    return graph.validate(plan, *await allowed(db, plan.agent))


def plan_of(w: s.Row) -> m.ArchitectGraph:
    return m.ArchitectGraph.model_validate(
        {k: w[k] for k in ("nodes", "edges", "max_calls", "agent")}
    )


async def shown(db, w: s.Row) -> s.Row:
    return {"source": "owner"} | w | {"issues": (await checked(db, plan_of(w))).issues}


async def find(db, id: UUID) -> s.Row:
    for agent in paths.PATHS:
        if paths.path_id(agent) == id:
            return paths.path_of(agent) or {}
    return await one(db, "select * from architect.workflows where id=:i", i=id)


@router.get("/workflows", response_model=ListPage[m.ArchitectWorkflow])
async def workflows(db: DB, page: Page, agent: Slug | None = None):
    """The path in the code comes first. An agent without one has none here."""
    code = [
        path
        for slug in paths.PATHS
        if agent in (None, slug) and (path := paths.path_of(slug))
    ]
    own = await rows(
        db,
        "select * from architect.workflows where agent=:a or cast(:a as text) is null order by created_at desc,id",
        a=agent,
    )
    result = page.page([*code, *own])
    result["items"] = [await shown(db, w) for w in result["items"]]
    return result


@router.get("/workflows/{id}", response_model=m.ArchitectWorkflow)
async def workflow(id: UUID, db: DB):
    return await shown(db, await find(db, id))


@router.post("/workflows", response_model=m.ArchitectWorkflow)
async def add_workflow(body: m.ArchitectWorkflowInput, db: DB, once: Once):
    if once.cached:
        return once.cached
    if body.copy_of:
        old = await find(db, body.copy_of)
        data = {
            k: old[k]
            for k in ("agent", "purpose", "kind", "nodes", "edges", "max_calls")
        } | {"title": f"{old['title'][:190]} (copy)"}
    else:
        data = body.model_dump(mode="json", by_alias=True, exclude={"copy_of"})
    w = await s.insert(db, "workflows", data)
    await s.log(db, "created", "workflow", w["id"])
    result = m.ArchitectWorkflow.model_validate(await shown(db, w))
    return await once.save(result.model_dump(mode="json", by_alias=True))


async def owned(db, id: UUID) -> s.Row:
    if id in {paths.path_id(a) for a in paths.PATHS}:
        conflict("This is the path in the code. Copy it to change it", "read_only")
    return await one(
        db, "select * from architect.workflows where id=:i for update", i=id
    )


@router.patch("/workflows/{id}", response_model=m.ArchitectWorkflow)
async def edit_workflow(id: UUID, body: m.ArchitectWorkflowPatch, db: DB):
    old = await owned(db, id)
    check(body.version, old["version"])
    data = body.model_dump(
        mode="json", by_alias=True, exclude_unset=True, exclude={"version"}
    )
    # Inner defaults are part of a saved plan, also when the request leaves them out.
    full = body.model_dump(mode="json", by_alias=True)
    data |= {k: full[k] for k in ("nodes", "edges") if k in data}
    w = await s.update(db, "workflows", id, data | {"version": old["version"] + 1})
    await s.log(db, "updated", "workflow", id)
    return await shown(db, w)


@router.delete("/workflows/{id}", status_code=204)
async def delete_workflow(id: UUID, db: DB):
    await owned(db, id)
    await execute(db, "delete from architect.workflows where id=:i", i=id)
    await s.log(db, "deleted", "workflow", id)
    return Response(status_code=204)


@router.post("/validate", response_model=m.ArchitectValidation)
async def validate(body: m.ArchitectGraph, db: DB):
    return await checked(db, body)


@router.post("/workflows/{id}/simulate", response_model=m.ArchitectSimulation)
async def simulate(id: UUID, body: m.ArchitectSimulate, db: DB):
    """Stub steps with invented times. Nothing is called and nothing is saved."""
    plan = plan_of(await find(db, id))
    result = await checked(db, plan)
    order = result.order
    if not result.valid:
        conflict("Solve the problems of this workflow first", "invalid_workflow")
    assert order is not None
    if {f.node for f in body.fail} - {n.id for n in plan.nodes}:
        s.refuse(422, "validation_error", "A failure names a step that does not exist")
    end = graph.simulate(plan, order, body.fail)
    wall = max((x.end_ms or 0 for x in end["spans"]), default=0)
    failure = None
    if end["outcome"] == "limit":
        failure = "budget"
    elif end["outcome"] == "failed":
        last = end["spans"][-1]
        fault = next(f for f in body.fail if last.id.rsplit(":", 1)[0] == f.node)
        failure = (
            "timeout"
            if fault.kind == "timeout"
            else {"model": "model_error", "tool": "tool_error"}.get(last.kind, "other")
        )
    return end | runs.analyse(end["spans"], wall, failure) | {"clock": body.clock}


@router.post("/compare", response_model=m.ArchitectComparison)
async def compare(body: m.ArchitectCompare):
    return graph.compare(body)
