"""Decision memos, what leaves with them, trials and the inbox."""

from typing import Any
from uuid import UUID

from fastapi import APIRouter

from atlas.core.auth import Once, digest
from atlas.core.db import DB, Page, check, conflict, encode, first, one, rows
from atlas.core.models import Artifact, Handoff, ListPage, Transfer
from atlas.core.records import ART, artifact, transfer
from atlas.core.secrets import mask

from . import models as m
from . import rules
from . import store as s
from .alternatives import load_matrix, stamp
from .feedback import count_all

router = APIRouter()
NO_EVIDENCE = "No credible evidence yet"
BRIEF = (
    "question",
    "user",
    "situation",
    "workaround",
    "friction",
    "outcome",
    "objective",
    "hours_ceiling",
    "distribution",
    "decide_by",
    "hypothesis",
)
# Here a statement is an argument. In the other fields it is a condition or a question.
ARGUES = ("best_for", "best_against", "decisive_reason", "learning_artifact")
REASONS = {
    "brief": "The question or its limits changed",
    "estimate": "The estimate changed",
    "evidence": "The evidence changed",
    "feedback": "The feedback changed",
    "matrix": "The comparison changed",
    "trials": "A trial was closed",
    "changes": "You marked a change that affects this decision",
}


async def basis_now(
    db, decision: s.Row
) -> tuple[dict[str, str], s.Row, dict[str, Any]]:
    """(a hash for each part that a memo rests on, the counts, the matrix)."""
    id = decision["id"]
    built = await load_matrix(db, id)
    items, counts = await count_all(db, id)
    evidence = await rows(
        db,
        "select id,kind,strength,side,title,excerpt from intel.evidence where decision_id=:d order by id",
        d=id,
    )
    trials = await rows(
        db,
        "select id,outcome from intel.trials where decision_id=:d and status='closed' order by id",
        d=id,
    )
    marked = await rows(
        db,
        "select id from intel.changes where decision_id=:d and changes_decision order by id",
        d=id,
    )
    feedback = [
        [i[k] for k in ("id", "origin_id", "kind", "counterexample")] for i in items
    ]
    parts = {
        "brief": [decision[k] for k in BRIEF],
        "estimate": decision["estimate"],
        "evidence": evidence,
        "feedback": [feedback, counts],
        "trials": trials,
        "changes": marked,
    }
    hashes = {k: digest(encode(v)) for k, v in parts.items()}
    return hashes | {"matrix": stamp(built)}, counts, built


async def memos_out(db, found: list[s.Row]) -> list[s.Row]:
    """All of one decision."""
    if not found:
        return []
    hashes, _, _ = await basis_now(
        db, await s.get_decision(db, found[0]["decision_id"])
    )
    titles = {
        str(e["id"]): e["title"]
        for e in await rows(
            db,
            "select id,title from intel.evidence where decision_id=:d and private",
            d=found[0]["decision_id"],
        )
    }
    result = []
    for memo in found:
        basis = memo["basis"]
        reasons = [t for k, t in REASONS.items() if basis["hashes"][k] != hashes[k]]
        result.append(
            memo["body"]
            | {
                k: memo[k]
                for k in ("id", "decision_id", "number", "created_at", "sha256")
            }
            | {
                "counts": basis["counts"],
                "matrix_sha256": basis["hashes"]["matrix"],
                "leads_with": basis["leads_with"],
                # The title of a private item is never copied into the memo.
                "evidence": [
                    e
                    | {
                        "title": e["title"]
                        or titles.get(e["id"], "Deleted private item")
                    }
                    for e in basis["evidence"]
                ],
                "stale": bool(reasons),
                "stale_reasons": reasons,
            }
        )
    return result


async def _memo(db, id: UUID) -> s.Row:
    return (
        await memos_out(
            db, [await one(db, "select * from intel.memos where id=:i", i=id)]
        )
    )[0]


@router.get("/decisions/{id}/memos", response_model=ListPage[m.IntelMemo])
async def memos(id: UUID, db: DB, page: Page):
    found = await page.query(
        db, "select * from intel.memos where decision_id=:d order by number desc", d=id
    )
    return found | {"items": await memos_out(db, found["items"])}


@router.get("/memos/{id}", response_model=m.IntelMemo)
async def read_memo(id: UUID, db: DB):
    return await _memo(db, id)


@router.post("/decisions/{id}/memos", response_model=m.IntelMemo)
async def write_memo(id: UUID, body: m.IntelMemoInput, db: DB, once: Once):
    """Numbered, and never changed. A new view is a new memo."""
    if once.cached:
        return once.cached
    await s.own(db, id)
    decision = await s.get_decision(db, id)
    if decision["market"] > 0:
        for name in ("demand_behaviour", "stop_rule"):
            if not getattr(body, name):
                s.refuse(
                    422,
                    "validation_error",
                    f"{name}: needed because the market counts for this decision",
                )
    found = [
        {"field": name, "sentence": sentence}
        for name in ARGUES
        for sentence in rules.unsupported_demand(getattr(body, name) or "")
    ]
    if found and not body.confirm_unsupported:
        s.refuse(
            422,
            "unsupported_demand",
            f"{found[0]['field']}: counts of records do not show this",
            {"items": found},
        )
    chosen = await s.members(db, id, "evidence", body.evidence_ids)
    credible = any(e["strength"] in ("observed", "independent") for e in chosen)
    hashes, counts, built = await basis_now(db, decision)
    data = body.model_dump(exclude={"evidence_ids", "confirm_unsupported"})
    data["unsupported"] = found
    basis = {
        "hashes": hashes,
        "counts": counts,
        "leads_with": None if credible else NO_EVIDENCE,
        "evidence": [
            {
                k: str(e[k]) if k == "id" else e[k]
                for k in ("id", "strength", "side", "private")
            }
            | {"title": None if e["private"] else e["title"]}
            for e in chosen
        ],
    }
    last = await one(
        db,
        "select coalesce(max(number),0) n from intel.memos where decision_id=:d",
        d=id,
    )
    number = last["n"] + 1
    memo = await s.insert(
        db,
        "memos",
        {
            "decision_id": id,
            "number": number,
            "body": data,
            "basis": basis,
            "sha256": digest(encode({"number": number, "body": data, "basis": basis})),
            "basis_sha256": digest(encode(hashes)),
        },
    )
    pages = {c["snapshot"]["id"] for c in built["columns"] if c["snapshot"]} | {
        x["snapshot_id"]
        for r in built["rows"]
        for c in r["cells"]
        for x in c["sources"]
    }
    await s.insert_many(
        db,
        "memo_snapshots",
        [{"memo_id": memo["id"], "snapshot_id": p} for p in sorted(pages)],
    )
    await s.remember(
        db,
        id,
        "memo",
        f"Memo {number}",
        recommendation=body.recommendation,
        reason=body.decisive_reason,
        wrong_if=body.wrong_if,
    )
    await s.log(db, "created", "memo", memo["id"])
    return await once.save(await _memo(db, memo["id"]))


# What leaves RADAR


def _line(text: Any) -> str:
    """One masked line that cannot start a heading, a list or a table cell."""
    return " ".join(mask(str(text or "")).split()).replace("|", "\\|")


def _counts(c: s.Row) -> str:
    text = f"{c['records']} feedback records from {c['origins']} independent origins"
    d = c["denominator"]
    if d:
        text += f", {d['n']} of {d['of']} ({_line(d['group'])})"
    return text + ". This is no sample and shows no market size or price."


async def _head(db, memo: s.Row, decision: s.Row) -> list[str]:
    lines = [
        f"# Decision memo {memo['number']}",
        "",
        f"**Question:** {_line(decision['question'])}",
    ]
    if decision["is_demo"]:
        lines += ["", "Synthetic demo data."]
    if memo["leads_with"]:
        lines += ["", f"**{memo['leads_with']}.**"]
    if memo["stale"]:
        lines += ["", f"Out of date: {'. '.join(memo['stale_reasons'])}."]
    lines += ["", f"**Recommendation:** {memo['recommendation']}"]
    for name, label in (
        ("decisive_reason", "Decisive reason"),
        ("best_for", "Strongest argument for"),
        ("best_against", "Strongest argument against"),
        ("wrong_if", "Wrong if"),
        ("learning_artifact", "Shows the new skill"),
        ("demand_behaviour", "Behaviour to observe"),
        ("stop_rule", "Stop rule"),
    ):
        if memo[name]:
            lines += ["", f"**{label}:** {_line(memo[name])}"]
    if memo["unsupported"]:
        lines += ["", "**Not supported by the evidence:**"]
        lines += [f"- {_line(u['sentence'])}" for u in memo["unsupported"]]
    return lines


def _brief(decision: s.Row) -> list[str]:
    lines = ["", "## Problem"]
    for name, label in (
        ("user", "For"),
        ("situation", "Situation"),
        ("workaround", "Today"),
        ("friction", "Friction"),
        ("outcome", "Wanted"),
        ("hypothesis", "Hypothesis"),
    ):
        if decision[name]:
            lines.append(f"- {label}: {_line(decision[name])}")
    o = decision["objective"]
    lines += [
        "",
        "## Constraints",
        f"- Weights: personal {o['personal']}, learning {o['learning']}, market {o['market']}",
    ]
    if decision["hours_ceiling"] is not None:
        lines.append(f"- At most {float(decision['hours_ceiling']):g} hours")
    if decision["decide_by"]:
        lines.append(f"- Decide by {decision['decide_by']}")
    if decision["distribution"]:
        lines.append(f"- Distribution: {_line(decision['distribution'])}")
    if decision["estimate"]:
        lines.append(f"- Estimate: {decision['estimate']['text']}")
    return lines


async def _trials(db, decision_id: UUID) -> list[str]:
    lines = []
    for t in await rows(
        db,
        "select * from intel.trials where decision_id=:d and status<>'abandoned' order by created_at,id",
        d=decision_id,
    ):
        lines += ["", f"### {_line(t['claim'])}", f"- Status: {t['status']}"]
        if t["hours_cap"] is not None:
            lines.append(f"- At most {float(t['hours_cap']):g} hours")
        for name, label in (
            ("unit", "Counted"),
            ("success_if", "Success if"),
            ("stop_if", "Stop if"),
            ("prediction", "Prediction"),
            ("result", "Result"),
            ("outcome", "Outcome"),
            ("owner_decision", "Decision"),
        ):
            if t[name]:
                lines.append(f"- {label}: {_line(t[name])}")
    return ["", "## Trials", *lines] if lines else []


async def _support(db, memo: s.Row) -> list[str]:
    """Evidence with its source. Private items are only counted."""
    shown = [e for e in memo["evidence"] if not e["private"]]
    found = {
        str(e["id"]): e
        for e in await rows(
            db,
            "select id,excerpt,url,observed_on from intel.evidence where id=any(cast(:i as uuid[])) and not private",
            i=[e["id"] for e in shown],
        )
    }
    lines = ["", "## Evidence", "", _counts(memo["counts"])]
    for e in shown:
        x = found.get(str(e["id"]))
        if not x:  # deleted, or made private since
            continue
        where = f", {_line(x['url'])}" if x["url"] else ""
        lines.append(
            f"- {e['side']}, {e['strength']}: {_line(e['title'])} ({x['observed_on']}{where}). {_line(x['excerpt'])}"
        )
    hidden = len(memo["evidence"]) - sum(str(e["id"]) in found for e in shown)
    if hidden:
        lines.append(f"- {hidden} private or deleted items are not shown")
    return lines


def _table(built: dict[str, Any]) -> list[str]:
    def head(c: s.Row) -> str:
        p = c["snapshot"]
        if not p:
            last = c["last_check"]
            return _line(c["alternative"]["name"]) + (
                " (check failed)" if last else " (not checked)"
            )
        scope = ", ".join(_line(p[k]) for k in ("plan", "region", "user_type") if p[k])
        return f"{_line(c['alternative']['name'])} ({scope + ', ' if scope else ''}{p['observed_on']})"

    lines = ["", "## Comparison today", ""]
    if built["rows"]:
        lines.append("| Task | " + " | ".join(map(head, built["columns"])) + " |")
        lines.append("| --- " * (len(built["columns"]) + 1) + "|")
        for r in built["rows"]:
            cells = [
                c["state"].replace("_", " ")
                + (f": {_line(c['text'])}" if c["text"] else "")
                for c in r["cells"]
            ]
            lines.append(f"| {_line(r['task'])} | " + " | ".join(cells) + " |")
    else:
        lines.append("Nothing was compared.")
    names = {c["key"]: head(c) for c in built["columns"]}
    for p in built["prices"]:
        why = (
            ""
            if p["comparable"]
            else f" Not comparable: {'; '.join(map(_line, p['why_not']))}."
        )
        lines.append("")
        lines.append(f"{names[p['column_key']]}: {p['shown']}.{why}")
    return lines


@router.post("/memos/{id}/export", response_model=Artifact)
async def export_memo(id: UUID, db: DB):
    memo = await _memo(db, id)
    decision = await s.get_decision(db, memo["decision_id"])
    lines = await _head(db, memo, decision) + _brief(decision)
    if memo["unresolved"]:
        lines += [
            "",
            "## Open questions",
            *(f"- {_line(u)}" for u in memo["unresolved"]),
        ]
    lines += await _support(db, memo)
    lines += _table(await load_matrix(db, decision["id"]))
    lines += await _trials(db, decision["id"])
    return await artifact(
        db,
        "radar",
        "memo",
        f"Decision memo {memo['number']}",
        "\n".join(lines) + "\n",
        None,
        demo=decision["is_demo"],
    )


@router.post("/memos/{id}/share", response_model=Handoff)
async def share_memo(id: UUID, body: m.IntelShare, db: DB, once: Once):
    """Problem, constraints, recommendation and trials. The owner approves it in core."""
    if once.cached:
        return once.cached
    memo = await _memo(db, id)
    decision = await s.get_decision(db, memo["decision_id"])
    hidden = sum(e["private"] for e in memo["evidence"])
    lines = await _head(db, memo, decision) + _brief(decision)
    lines += ["", "## Basis", "", _counts(memo["counts"])]
    lines.append(
        f"{len(memo['evidence'])} pieces of evidence, {hidden} of them private and not included."
    )
    lines += await _trials(db, decision["id"])
    title = f"Decision memo {memo['number']}"
    a = await artifact(
        db,
        "radar",
        "memo_summary",
        title,
        "\n".join(lines) + "\n",
        None,
        demo=decision["is_demo"],
    )
    return await transfer(
        db,
        Transfer(
            to=body.to,
            intent=title,
            artifact_ids=[a["id"]],
            note=mask(body.note),
            expected_output="Decide on the next small step and say what is unclear.",
        ),
        once,
    )


# Trials

NEEDED = (
    "unit",
    "hours_cap",
    "success_if",
    "stop_if",
    "if_success",
    "if_failure",
    "prediction",
)
PLAN = ("claim", *NEEDED)
RESULT = ("result", "outcome", "owner_decision")
NEXT = {
    "proposed": {"proposed", "running", "abandoned"},
    "running": {"running", "closed", "abandoned"},
}


@router.get("/trials", response_model=ListPage[m.IntelTrial])
async def trials(decision_id: UUID, db: DB, page: Page):
    return await page.query(
        db,
        "select * from intel.trials where decision_id=:d order by created_at desc,id",
        d=decision_id,
    )


async def create_trial(db, body: m.IntelTrialInput) -> s.Row:
    t = await s.insert(db, "trials", body.model_dump())
    await s.log(db, "created", "trial", t["id"])
    return t


@router.post("/trials", response_model=m.IntelTrial)
async def add_trial(body: m.IntelTrialInput, db: DB):
    await s.own(db, body.decision_id)
    return await create_trial(db, body)


@router.patch("/trials/{id}", response_model=m.IntelTrial)
async def edit_trial(id: UUID, body: m.IntelTrialPatch, db: DB):
    """The plan locks at the start, the result at the end."""
    decision, t = await s.owned(db, "trials", id)
    check(body.version, t["version"])
    change = s.sent(body)
    status: str = change.get("status") or t["status"]
    if t["status"] not in NEXT or (
        t["started_on"] and any(change.get(k, t[k]) != t[k] for k in PLAN)
    ):
        conflict("This part of the trial no longer changes", "locked")
    if status not in NEXT[t["status"]]:
        conflict(f"A {t['status']} trial cannot become {status}")
    new = t | change
    day = await s.today(db)
    if status == "running":
        _need(new, NEEDED, "before it starts")
        change["started_on"] = t["started_on"] or day
    if status == "closed":
        _need(new, RESULT, "before it closes")
        change["closed_on"] = max(day, t["started_on"])
    elif new["outcome"]:
        s.refuse(422, "validation_error", "outcome: only a closed trial has one")
    was = t["status"]
    t = await s.update(db, "trials", id, change)
    if status == "closed":
        await s.remember(
            db,
            decision["id"],
            "trial_closed",
            f"Trial closed: {t['outcome']}. {t['claim']}",
            reason=t["owner_decision"],
        )
    await s.log(db, status if status != was else "updated", "trial", id)
    return t


def _need(t: s.Row, names: tuple[str, ...], when: str) -> None:
    missing = [
        n for n in names if t[n] is None or (isinstance(t[n], str) and not t[n].strip())
    ]
    if missing:
        s.refuse(
            422,
            "validation_error",
            f"{', '.join(missing)}: needed {when}",
            {"fields": missing},
        )


# Inbox

INBOX = """from core.handoffs h where h.recipient='radar' and h.status='accepted'
and not exists(select 1 from intel.evidence e where e.handoff_id=h.id)"""


@router.get("/inbox", response_model=m.IntelInbox)
async def inbox(db: DB):
    """Accepted work of other agents that no decision uses yet."""
    found = await rows(
        db,
        f'select h.id handoff_id,h.sender as "from",h.note {INBOX} order by h.created_at desc,h.id limit 100',
    )
    names = ",".join("a." + c for c in ART.split(","))
    files = await rows(
        db,
        f"""select x.handoff_id,{names} from core.handoff_artifacts x join core.artifacts a on a.id=x.artifact_id
    where x.handoff_id=any(:ids) order by a.created_at,a.id""",
        ids=[h["handoff_id"] for h in found],
    )
    return {
        "items": [
            h | {"artifacts": [f for f in files if f["handoff_id"] == h["handoff_id"]]}
            for h in found
        ]
    }


async def has_inbox(db) -> bool:
    return bool(await first(db, f"select h.id {INBOX} limit 1"))
