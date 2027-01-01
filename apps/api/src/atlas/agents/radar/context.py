"""What RADAR's chat and models may see.

A chat model may be outside this computer. Private evidence and feedback appear
only as counts, and everything else is masked.
"""

from typing import Any
from uuid import UUID

from atlas.core.db import first, one, rows
from atlas.core.secrets import mask

from . import store as s
from .alternatives import load_matrix
from .feedback import count_all
from .memos import has_inbox, memos_out

TEXTS = (
    "question",
    "user",
    "situation",
    "workaround",
    "friction",
    "outcome",
    "distribution",
    "hypothesis",
)


def brief(d: s.Row) -> s.Row:
    return {k: mask(d[k])[:1500] for k in TEXTS} | {
        "objective": d["objective"],
        "hours_ceiling": None
        if d["hours_ceiling"] is None
        else float(d["hours_ceiling"]),
        "decide_by": d["decide_by"],
        "estimate": d["estimate"] and d["estimate"]["text"],
    }


async def public_evidence(db, id: UUID, limit: int = 30) -> tuple[list[s.Row], int]:
    """(what may be shown, how many private items were left out)."""
    found = await rows(
        db,
        """select id,kind,strength,side,title,excerpt,observed_on from intel.evidence
    where decision_id=:d and not private order by observed_on desc,id limit :n""",
        d=id,
        n=limit,
    )
    hidden = await one(
        db,
        "select count(*)::int n from intel.evidence where decision_id=:d and private",
        d=id,
    )
    return [
        e | {"title": mask(e["title"]), "excerpt": mask(e["excerpt"])} for e in found
    ], hidden["n"]


async def public_feedback(db, id: UUID, limit: int = 60) -> list[s.Row]:
    return [
        f | {"text": mask(f["text"])[:600]}
        for f in await rows(
            db,
            """select id,text,kind,origin_id,counterexample,posted_on from intel.feedback_items
    where decision_id=:d and not private order by created_at,position,id limit :n""",
            d=id,
            n=limit,
        )
    ]


async def small_matrix(db, id: UUID) -> s.Row:
    built = await load_matrix(db, id)
    return {
        "columns": [
            {
                "name": mask(c["alternative"]["name"]),
                "kind": c["alternative"]["kind"],
                "snapshot": c["snapshot"],
                "last_check": c["last_check"] and c["last_check"]["check"],
            }
            for c in built["columns"]
        ],
        "rows": [
            {
                "task": mask(r["task"]),
                "cells": [
                    {"state": c["state"], "text": mask(c["text"])} for c in r["cells"]
                ],
                "comparable": r["comparable"],
                "why_not": r["why_not"],
            }
            for r in built["rows"][:40]
        ],
        "prices": [
            {k: p[k] for k in ("shown", "per_month", "comparable", "why_not")}
            for p in built["prices"]
        ],
    }


async def read_decision(id: UUID | None, db):
    d = await s.get_decision(db, id)  # type: ignore[arg-type]
    shown, hidden = await public_evidence(db, d["id"])
    return brief(d) | {
        "id": d["id"],
        "status": d["status"],
        "recommendation": d["recommendation"],
        "counts": d["counts"],
        "warnings": [w["text"] for w in d["warnings"]],
        "evidence": shown,
        "private_evidence_left_out": hidden,
        "comparison": await small_matrix(db, d["id"]),
    }


async def read_memo(id: UUID | None, db):
    memo = (
        await memos_out(
            db, [await one(db, "select * from intel.memos where id=:i", i=id)]
        )
    )[0]
    texts = (
        "best_for",
        "best_against",
        "decisive_reason",
        "wrong_if",
        "learning_artifact",
        "demand_behaviour",
        "stop_rule",
    )
    keep = ("id", "number", "recommendation", "counts", "leads_with", "stale_reasons")
    return {k: memo[k] for k in keep} | {
        **{k: mask(memo[k] or "") for k in texts},
        "unresolved": [mask(u) for u in memo["unresolved"]],
        "not_supported": [mask(u["sentence"]) for u in memo["unsupported"]],
        "evidence": [
            {k: mask(e[k]) for k in ("title", "strength", "side")}
            for e in memo["evidence"]
            if not e["private"]
        ],
        "private_evidence_left_out": sum(e["private"] for e in memo["evidence"]),
    }


async def read_decisions(id: UUID | None, db):
    if id:
        return await read_decision(id, db)
    found = await rows(
        db,
        "select id,question,status,recommendation,decide_by from intel.decisions order by updated_at desc,id limit 25",
    )
    return {"items": [d | {"question": mask(d["question"])} for d in found]}


async def read_feedback(id: UUID | None, db) -> dict[str, Any]:
    """Records that are not private, with counts of all."""
    if not id:
        return {"note": "Name a decision by its ID."}
    await s.get_decision(db, id)
    items, counts = await count_all(db, id)
    shown = await public_feedback(db, id)
    return {"counts": counts, "items": shown, "left_out": len(items) - len(shown)}


async def next_actions(db) -> list[dict]:
    """Counts only: Home shows them outside RADAR, so no question is given."""

    def action(title, detail):
        return {"agent": "radar", "title": title, "detail": detail, "href": "/radar"}

    out = []
    day = await s.today(db)
    n = await one(
        db,
        """select count(*) filter(where status<>'decided' and decide_by<=:d)::int due,
    count(*) filter(where status<>'decided')::int open,
    (select count(*)::int from intel.changes where consequential and changes_decision is null) changes,
    (select count(*)::int from intel.trials where status='running') running from intel.decisions""",
        d=day,
    )
    if n["due"]:
        out.append(action("Decide", f"{n['due']} due"))
    if await has_inbox(db):
        out.append(action("Use shared work", "Approved work is in the inbox"))
    if n["running"]:
        out.append(action("Record a trial", f"{n['running']} running"))
    if n["changes"]:
        out.append(action("Review changes", f"{n['changes']} not reviewed"))
    if not await first(db, "select id from intel.decisions limit 1"):
        out.append(action("Write down a decision", "Is this worth the next weekend?"))
    return out
