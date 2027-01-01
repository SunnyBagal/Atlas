"""What LOOM's chat may see: setups, step labels and numbers. No title, answer or
input of a run, no note of the owner and no case of LENS. Texts are masked."""

from uuid import UUID

from atlas.core.db import rows
from atlas.core.secrets import mask

from . import proposals, registry, revisions, runs
from . import store as s


async def read_revision(id: UUID | None, db) -> s.Row:
    assert id
    r = await revisions.shown(db, await revisions.revision_row(db, id))
    used = await s.active(db, r["agent"])
    evaluation = r["evaluation"]
    return {
        **{k: r[k] for k in ("agent", "number", "status", "model_profile", "budget")},
        **{k: r[k] for k in ("tools", "permission_changes", "budget_change")},
        "blockers": [b["text"] for b in r["blockers"]],
        "evaluation": evaluation and {k: evaluation[k] for k in ("verdict", "kind")},
        "prompt_changes": [
            {"kind": x.kind, "text": mask(x.text)[:1500]}
            for x in revisions.rules.prompt_diff(used["prompt"], r["prompt"])
            if x.kind != "same"
        ]
        if used
        else [],
        "prompt": mask(r["prompt"])[:5000],
    }


async def read_trace(id: UUID | None, db) -> s.Row:
    assert id
    return proposals.brief(await runs.read(db, id))


async def read_proposal(id: UUID | None, db) -> s.Row:
    assert id
    return await proposals.facts(db, await proposals.read(db, id))


async def read_manifests(id: UUID | None, db) -> s.Row:
    found = await registry.manifests(db)
    return {
        "items": [
            {
                **{k: x[k] for k in ("agent", "status", "model_profile", "budget")},
                **{k: x[k] for k in ("runs_30d", "failed_30d", "mock_30d")},
                "version": x["active"] and x["active"]["number"],
                "tools": [t["name"] for t in x["tools"] if t["enabled"]],
                "gaps": [g["text"] for g in x["gaps"]],
            }
            for x in found["items"]
        ]
    }


async def read_traces(id: UUID | None, db) -> s.Row:
    """One by ID, or the newest that did not go well."""
    if id:
        return await read_trace(id, db)
    return {
        "items": [
            {
                "run_id": str(t["run"]["id"]),
                "agent": t["run"]["agent"],
                "label": t["run"]["label"],
                "failure": t["failure"],
                "wall_ms": t["wall_ms"],
                "version": t["revision_number"],
            }
            for t in await runs.recent(db)
        ]
    }


async def read_versions(id: UUID | None, db) -> s.Row:
    """One by ID, or every version by number and state."""
    if id:
        return await read_revision(id, db)
    found = await rows(
        db,
        "select id,agent,number,status,created_by from architect.revisions order by agent,number desc limit 60",
    )
    return {"items": [r | {"id": str(r["id"])} for r in found]}


async def next_actions(db) -> list[dict]:
    found = await rows(
        db,
        "select agent from architect.revisions where status='draft' and created_by='seed' order by created_at",
    )
    if not found:
        return []
    names = ", ".join(dict.fromkeys(r["agent"].upper() for r in found))
    return [
        {
            "agent": "loom",
            "title": "Look at a changed setup",
            "detail": f"The code offers a new version: {names}",
            "href": "/loom/versions",
        }
    ]
