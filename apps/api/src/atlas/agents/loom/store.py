"""Shared reads and writes of the architect schema.

Every change of an agent's revisions locks that agent first. So two approvals, a
rollback and an edit at the same moment run one after the other.
"""

from typing import Any, NoReturn
from uuid import UUID

from fastapi import HTTPException

from atlas.core.db import encode, execute, first, now, one, rows
from atlas.core.jobs import audit

from . import models as m
from .setup import FIELDS, fingerprint

type Row = dict[str, Any]
JSON = {
    "nodes",
    "edges",
    "items",
    "reasons",
    "regression_cases",
    "permission_changes",
    "budget_change",
}


def refuse(status: int, code: str, message: str, details: Any = None) -> NoReturn:
    raise HTTPException(status, {"code": code, "message": message, "details": details})


def _params(data: Row) -> Row:
    return {k: encode(v) if k in JSON else v for k, v in data.items()}


async def insert(db, table: str, data: Row) -> Row:
    return await one(
        db,
        f"insert into architect.{table}({','.join(data)}) values({','.join(':' + k for k in data)}) returning *",
        **_params(data),
    )


async def update(db, table: str, id: UUID, data: Row) -> Row:
    return await one(
        db,
        f"update architect.{table} set {','.join(f'{k}=:{k}' for k in data)} where id=:i returning *",
        i=id,
        **_params(data),
    )


async def log(db, action: str, kind: str, id: UUID, text: str = "") -> None:
    """Activity is read outside LOOM, so it holds no text of the owner."""
    await audit(db, action, kind, id, text or f"LOOM {kind} {action}")


async def lock(db, agent: str) -> None:
    await one(
        db,
        "select slug from core.agents where slug=:a for no key update",
        a=agent,
    )


async def registered(db, agent: str) -> Row:
    """The setup in the code, as it was seeded. It lists every tool that exists."""
    row = await one(db, "select manifest from core.agents where slug=:a", a=agent)
    return row["manifest"]


async def active(db, agent: str) -> Row | None:
    return await first(
        db,
        "select * from architect.revisions where agent=:a and status='active'",
        a=agent,
    )


def ref(row: Row) -> Row:
    return {"revision_id": row["id"], "number": row["number"], "sha256": row["sha256"]}


def setup_of(row: Row) -> Row:
    """The form that `fingerprint` and the diff read."""
    return {
        "prompt": row["prompt"],
        "model_profile": row["model_profile"],
        "budget": {k: row[k] for k in FIELDS},
        "tools": row["tools"],
    }


async def add_revision(db, agent: str, setup: Row, **data) -> Row:
    """The caller holds the lock of the agent."""
    last = await one(
        db,
        "select coalesce(max(number),0) n from architect.revisions where agent=:a",
        a=agent,
    )
    return await insert(
        db,
        "revisions",
        {
            "agent": agent,
            "number": last["n"] + 1,
            "prompt": setup["prompt"],
            "model_profile": setup["model_profile"],
            "tools": sorted(set(setup["tools"])),
            "sha256": fingerprint(agent, setup),
            **setup["budget"],
            **data,
        },
    )


async def offer_setup(db, agent: str, manifest: Row, prompt: str, version: int) -> None:
    """Called by the seed. The first setup becomes active. A later one is only offered
    as a draft, once, so that no start of the app undoes or changes what the owner chose."""
    if manifest["status"] != "active":
        return
    await lock(db, agent)
    setup = {
        "prompt": prompt,
        "model_profile": manifest["model_profile"],
        "budget": {k: manifest["budget"][k] for k in FIELDS},
        "tools": [t["name"] for t in manifest["tools"]],
    }
    m.ArchitectBudget.model_validate(setup["budget"])
    new = await first(
        db,
        "insert into architect.offers(agent,sha256) values(:a,:h) on conflict do nothing returning id",
        a=agent,
        h=fingerprint(agent, setup),
    )
    if not new:
        return
    used = await active(db, agent)
    if used is None:
        await add_revision(
            db,
            agent,
            setup,
            created_by="seed",
            prompt_version=version,
            note="The setup in the code when LOOM first saw this agent",
            status="active",
            activated_at=now(),
        )
    elif not await first(
        db,
        "select id from architect.revisions where agent=:a and sha256=:h",
        a=agent,
        h=fingerprint(agent, setup),
    ):
        await add_revision(
            db,
            agent,
            setup,
            parent_id=used["id"],
            created_by="seed",
            prompt_version=version,
            note="The code of this agent changed",
        )


WAITING = """select v.id,v.agent from architect.revisions v where v.status='awaiting_approval'
and not exists(select 1 from architect.requests q join core.approvals p on p.id=q.approval_id
  where q.revision_id=v.id and p.status='pending')"""


async def restore_undecided(db) -> None:
    """A request that was rejected or that ran out leaves the revision where it was."""
    from atlas.core.records import expire

    await expire(db)
    for r in await rows(db, WAITING):
        await lock(db, r["agent"])
        # Somebody may have decided or asked again before the lock was free.
        if await first(db, WAITING + " and v.id=:i", i=r["id"]):
            await put_back(db, r["id"])


async def put_back(db, revision_id: UUID) -> None:
    """The caller holds the lock of the agent."""
    await execute(
        db,
        """update architect.revisions set status=(select back_to from architect.requests
      where revision_id=:i order by created_at desc limit 1) where id=:i and status='awaiting_approval'""",
        i=revision_id,
    )
