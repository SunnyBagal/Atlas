"""RADAR through the API on a real database. All records here are synthetic."""

import asyncio
import json
import time
from datetime import UTC, date, datetime, timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy.exc import IntegrityError

from atlas.agents.radar import context, demo, suggest
from atlas.core import assist, discovery
from atlas.core.db import engine, execute, one, rows
from atlas.core.jobs import claim
from atlas.core.models import Usage
from atlas.core.records import artifact
from atlas.main import app
from atlas.worker import process

TODAY = datetime.now(UTC).astimezone(ZoneInfo("Asia/Kolkata")).date()
MARK = "Zanzibar"
PAGE = "Pro plan. Export to CSV is included. Sync is not available. Up to 5 files."
POST = "https://forum.example/t/1"
COPIES = [
    {"text": "It loses my text", "author": "Anna Lee", "url": POST},
    {
        "text": f"RT: it loses my text! {POST}",
        "author": "Bob Ray",
        "url": "https://x.com/bobray/status/5",
    },
    {"text": f"It loses my text {POST}", "author": "Carl Poe"},
    {
        "text": "It loses my text",
        "author": "Dora Kim",
        "url": "https://forum.example/t/2",
    },
]
MEMO = {
    "recommendation": "investigate",
    "best_for": "The same loss is reported twice.",
    "best_against": "Alpha already exports the text.",
    "decisive_reason": "We do not know yet how often it happens.",
    "wrong_if": "The loss never happens in a week of use.",
}


@pytest.fixture(autouse=True)
def no_ollama(monkeypatch):
    async def offline():
        return None, set(), False

    monkeypatch.setattr(discovery, "inventory", offline)


async def ok(response, status=200):
    result = await response
    assert result.status_code == status, result.text
    return result.json() if result.content else None


async def fails(response, status, code=None):
    result = await response
    assert result.status_code == status, result.text
    error = result.json()["error"]
    if code:
        assert error["code"] == code, error
    return error


async def work():
    async with engine.begin() as db:
        job = await claim(db)
    await process(job)
    async with engine.connect() as db:
        return await one(
            db, "select status,result,error from core.runs where id=:i", i=job["run_id"]
        )


async def decision(client, **more):
    body = {
        "question": "Would a local rewrite tool save time?",
        "hypothesis": "It saves an hour a week.",
    }
    return await ok(client.post("intel/decisions", json=body | more))


async def get(client, path, **params):
    return await ok(client.get(f"intel/{path}", params=params))


async def patch(client, path, item, **change):
    return await ok(
        client.patch(
            f"intel/{path}/{item['id']}", json={"version": item["version"]} | change
        )
    )


async def other_tool(client, d, name="Alpha", **more):
    body = {"decision_id": d["id"], "name": name, "kind": "direct"} | more
    return await ok(client.post("intel/alternatives", json=body))


async def snapshot(client, a, text=PAGE, days=0, status=200, **more):
    body = {
        "alternative_id": a["id"],
        "plan": "Pro",
        "region": "IN",
        "user_type": "single",
        "observed_on": str(TODAY - timedelta(days=days)),
        "text": text,
        "check": "ok",
    } | more
    return await ok(client.post("intel/snapshots", json=body), status)


def cell(p, task, state, words, text="", page=PAGE):
    at = page.index(words)
    return {
        "snapshot_id": p["id"],
        "task": task,
        "state": state,
        "text": text,
        "quote": {"start": at, "end": at + len(words)},
    }


async def put(client, *args, **more):
    return await ok(client.put("intel/features", json=cell(*args, **more)))


async def add_feedback(client, d, items=COPIES, import_id=None, **more):
    full = [
        {"source": "forum", "kind": "complaint", "private": False} | i for i in items
    ]
    body = {
        "import_id": import_id or str(uuid4()),
        "decision_id": d["id"],
        "items": full,
    } | more
    return await ok(client.post("intel/feedback", json=body))


async def add_evidence(client, d, **more):
    body = {
        "decision_id": d["id"],
        "kind": "docs",
        "strength": "observed",
        "side": "against",
        "title": "Export page",
        "excerpt": "Export to CSV is included",
        "observed_on": str(TODAY),
        "private": False,
    } | more
    return await ok(client.post("intel/evidence", json=body))


async def memo(client, d, **more):
    return await ok(client.post(f"intel/decisions/{d['id']}/memos", json=MEMO | more))


async def approve(client, handoff, choice="approve"):
    found = (await ok(client.get("approvals")))["items"]
    ask = next(a for a in found if a["id"] == handoff["approval_id"])
    await ok(
        client.post(
            f"approvals/{ask['id']}/decision",
            json={"decision": choice, "payload_hash": ask["payload_hash"]},
        )
    )


async def content(client, a):
    return (
        await client.get(f"artifacts/{a if isinstance(a, str) else a['id']}/content")
    ).text


# The whole flow


async def test_mvp(client):
    async with engine.begin() as db:
        shared = await artifact(
            db, "prism", "review", "A study", "Rewrites take long", None
        )
    handoff = await ok(
        client.post(
            "handoffs",
            json={
                "to": "radar",
                "intent": "share",
                "artifact_ids": [str(shared["id"])],
                "expected_output": "a decision",
                "note": "See claim 2",
            },
        )
    )
    assert (await get(client, "inbox"))["items"] == []
    d = await decision(
        client,
        objective={"personal": 50, "learning": 20, "market": 30},
        hours_ceiling=12,
    )
    paper = {
        "kind": "research",
        "strength": "independent",
        "side": "for",
        "artifact_id": str(shared["id"]),
    }
    await fails(
        client.post(
            "intel/evidence",
            json={
                "decision_id": d["id"],
                "title": "A",
                "excerpt": "",
                "observed_on": str(TODAY),
            }
            | paper,
        ),
        403,
    )
    await approve(client, handoff)
    box = (await get(client, "inbox"))["items"]
    assert [(b["from"], b["note"], len(b["artifacts"])) for b in box] == [
        ("prism", "See claim 2", 1)
    ]
    e = await add_evidence(client, d, **paper, handoff_id=box[0]["handoff_id"])
    assert e["from_agent"] == "prism" and (await get(client, "inbox"))["items"] == []

    d = await get(client, f"decisions/{d['id']}")
    assert d["hypothesis_locked_at"]
    await fails(
        client.patch(
            f"intel/decisions/{d['id']}",
            json={"version": d["version"], "hypothesis": "No"},
        ),
        409,
        "locked",
    )

    a, b = (
        await other_tool(client, d),
        await other_tool(client, d, "Beta", aliases=["Beta One"]),
    )
    p = await snapshot(
        client,
        a,
        price={"amount": 120, "currency": "USD", "period": "year", "per": "user"},
    )
    q = await snapshot(
        client,
        b,
        price={"amount": 12, "currency": "USD", "period": "month", "per": "user"},
    )
    await put(client, p, "Export", "observed", "Export to CSV", "CSV")
    await put(client, q, "export", "vendor_claimed", "Export to CSV", "CSV")
    await put(client, p, "Sync", "unavailable", "Sync is not available")
    table = await get(client, f"decisions/{d['id']}/matrix")
    assert [c["alternative"]["name"] for c in table["columns"]] == [
        "Current workaround",
        "Do nothing",
        "Alpha",
        "Beta",
    ]
    assert [[c["state"] for c in r["cells"][2:]] for r in table["rows"]] == [
        ["observed", "vendor_claimed"],
        ["unavailable", "unknown"],
    ]
    seen = table["rows"][0]["cells"][2]
    assert seen["quote"]["text"] == "Export to CSV" and seen["snapshot_id"] == p["id"]
    assert [(x["per_month"], x["comparable"]) for x in table["prices"]] == [
        (10, True),
        (12, True),
    ]

    done = await add_feedback(client, d, asked={"group": "Beta list", "of": 40})
    assert (done["added"], done["already"]) == (4, 0)
    assert done["counts"] == {
        "records": 4,
        "origins": 2,
        "denominator": {"n": 2, "of": 40, "group": "Beta list"},
    }

    span = {
        "build_hours": {"low": 8, "high": 12},
        "saved_per_week": {"low": 1, "high": 2},
        "upkeep_per_week": {"low": 0, "high": 0.5},
    }
    est = await ok(client.post(f"intel/decisions/{d['id']}/estimate", json=span))
    assert (est["verdict"], est["within_ceiling"], est["break_even_weeks"]) == (
        "pays_back",
        True,
        {"low": 4, "high": 24},
    )

    error = await fails(client.post(f"intel/decisions/{d['id']}/memos", json=MEMO), 422)
    assert "demand_behaviour" in error["message"]
    market = {
        "demand_behaviour": "Two people use it twice",
        "stop_rule": "Stop after two weeks without use",
    }
    first = await memo(
        client, d, **market, evidence_ids=[e["id"]], unresolved=["How often?"]
    )
    assert (first["number"], first["stale"], first["leads_with"]) == (1, False, None)
    assert first["counts"] == done["counts"]

    plan = {
        "decision_id": d["id"],
        "claim": "The loss happens weekly",
        "unit": "Losses in a week",
        "hours_cap": 3,
        "success_if": "3 or more",
        "stop_if": "None",
        "if_success": "Build a slice",
        "if_failure": "Stop",
        "prediction": "2",
    }
    t = await ok(client.post("intel/trials", json=plan))
    t = await patch(client, "trials", t, status="running")
    t = await patch(
        client,
        "trials",
        t,
        status="closed",
        result="No loss in a week",
        outcome="stop",
        owner_decision="Do not build it",
    )
    assert t["closed_on"] == str(TODAY) and t["prediction"] == "2"
    first = await get(client, f"memos/{first['id']}")
    assert first["stale_reasons"] == ["A trial was closed"]

    file = await ok(client.post(f"intel/memos/{first['id']}/export"))
    text = await content(client, file)
    for part in (
        "4 feedback records from 2 independent origins",
        "investigate",
        "| Export |",
        "USD 120 a year",
        "No loss in a week",
        "How often?",
    ):
        assert part in text
    h = await ok(
        client.post(
            f"intel/memos/{first['id']}/share",
            json={"to": "foundry", "note": "For you"},
        )
    )
    assert h["status"] == "needs_approval"
    assert "Stop if: None" in await content(client, h["artifact_ids"][0])
    await approve(client, h)

    done = await ok(
        client.post(
            f"intel/decisions/{d['id']}/decide",
            json={
                "recommendation": "stop",
                "reason": "It did not happen",
                "wrong_if": "It comes back",
            },
        )
    )
    assert done["status"] == "decided"
    again = await ok(
        client.post(
            f"intel/decisions/{d['id']}/reopen", json={"reason": "It came back"}
        )
    )
    assert (again["status"], again["recommendation"]) == ("reopened", None)
    past = (await get(client, f"decisions/{d['id']}/history"))["items"]
    assert [x["kind"] for x in past] == [
        "reopened",
        "decided",
        "trial_closed",
        "memo",
        "hypothesis_locked",
        "opened",
    ]
    assert past[1]["recommendation"] == "stop" and past[0]["reason"] == "It came back"


# Decisions


async def test_decision_rules(client):
    weights = {"personal": 50, "learning": 20, "market": 20}
    await fails(
        client.post("intel/decisions", json={"question": "Why?", "objective": weights}),
        422,
    )
    await fails(client.post("intel/decisions", json={"question": " "}), 422)
    d = await decision(client, hypothesis="", decide_by=str(TODAY - timedelta(days=1)))
    assert [w["kind"] for w in d["warnings"]] == ["overdue"]
    body = {
        "decision_id": d["id"],
        "kind": "docs",
        "strength": "guess",
        "side": "for",
        "title": "A",
        "excerpt": "",
        "observed_on": str(TODAY),
    }
    await fails(client.post("intel/evidence", json=body), 409, "hypothesis_missing")
    await fails(
        client.post(
            "intel/evidence",
            json=body | {"observed_on": str(TODAY + timedelta(days=1))},
        ),
        422,
    )
    d = await patch(client, "decisions", d, hypothesis="It helps", user="Me")
    assert d["user"] == "Me" and d["objective"] == {
        "personal": 100,
        "learning": 0,
        "market": 0,
    }
    await add_evidence(client, d, strength="vendor", side="for")
    d = await get(client, f"decisions/{d['id']}")
    assert [w["kind"] for w in d["warnings"]] == [
        "overdue",
        "weak_evidence",
        "one_sided",
    ]
    await fails(
        client.patch(f"intel/decisions/{d['id']}", json={"version": 1, "user": "X"}),
        409,
        "version_conflict",
    )


async def test_a_decided_question_is_closed_but_its_trial_goes_on(client):
    d = await decision(client)
    answer = {
        "recommendation": "reuse",
        "reason": "Good enough",
        "wrong_if": "It breaks",
    }
    path = f"intel/decisions/{d['id']}"
    await fails(client.post(f"{path}/decide", json=answer | {"reason": " "}), 422)
    await fails(
        client.post(f"{path}/reopen", json={"reason": "x"}), 409, "invalid_state"
    )
    d = await ok(client.post(f"{path}/decide", json=answer))
    await fails(client.post(f"{path}/decide", json=answer), 409, "invalid_state")
    await fails(
        client.patch(path, json={"version": d["version"], "user": "X"}), 409, "decided"
    )
    span = {"low": 1, "high": 1}
    await fails(
        client.post(
            f"{path}/estimate",
            json={"build_hours": span, "saved_per_week": span, "upkeep_per_week": span},
        ),
        409,
        "decided",
    )
    d = await patch(client, "decisions", d, revisit_when="Alpha drops export")
    assert d["revisit_when"] == "Alpha drops export"
    await ok(
        client.post("intel/trials", json={"decision_id": d["id"], "claim": "It holds"})
    )
    await add_evidence(client, d)


# Alternatives and snapshots


async def test_names_are_unique_in_a_decision(client):
    d, other = await decision(client), await decision(client)
    a = await other_tool(client, d, aliases=["Alpha Writer"])
    for name, more in (
        (" alpha  WRITER", {}),
        ("New", {"aliases": ["ALPHA"]}),
        ("Twice", {"aliases": ["twice"]}),
    ):
        await fails(
            client.post(
                "intel/alternatives",
                json={"decision_id": d["id"], "name": name, "kind": "direct"} | more,
            ),
            409,
            "duplicate",
        )
    await fails(
        client.post(
            "intel/alternatives",
            json={"decision_id": d["id"], "name": "Rest", "kind": "nothing"},
        ),
        409,
        "duplicate",
    )
    await other_tool(client, other)
    a = await patch(client, "alternatives", a, name="Alpha 2")
    assert (a["name"], a["aliases"]) == ("Alpha 2", ["Alpha Writer"])
    await other_tool(client, d, "Alpha")  # the old name is free again
    for x in (await get(client, "alternatives", decision_id=d["id"]))["items"][:2]:
        await fails(client.delete(f"intel/alternatives/{x['id']}"), 409, "required")
        await fails(
            client.patch(
                f"intel/alternatives/{x['id']}", json={"version": 1, "kind": "direct"}
            ),
            409,
            "required",
        )
    await ok(client.delete(f"intel/alternatives/{a['id']}"), 204)


async def test_unchanged_page_on_a_later_day_is_a_new_check(client):
    d = await decision(client)
    a = await other_tool(client, d)
    await snapshot(client, a, days=120)
    table = await get(client, f"decisions/{d['id']}/matrix")
    assert table["columns"][2]["snapshot"]["stale"] is True
    new = await snapshot(client, a)
    table = await get(client, f"decisions/{d['id']}/matrix")
    assert len(table["columns"]) == 3
    assert (
        table["columns"][2]["snapshot"]["id"],
        table["columns"][2]["snapshot"]["stale"],
    ) == (new["id"], False)
    assert (await get(client, "changes", decision_id=d["id"]))["items"] == []
    for more in (
        {"plan": "Free"},
        {"region": None},
        {"price": {"amount": 1, "currency": "USD", "period": "month"}},
        {"page_version": "2"},
    ):
        await snapshot(client, a, **more)
    await snapshot(client, a, text="", check="failed", failure="Timeout")
    body = {
        k: new[k]
        for k in (
            "alternative_id",
            "plan",
            "region",
            "user_type",
            "observed_on",
            "text",
            "check",
        )
    }
    error = await fails(client.post("intel/snapshots", json=body), 409, "duplicate")
    assert error["details"]["id"] == new["id"]


async def test_snapshot_rules(client):
    d = await decision(client)
    a = await other_tool(client, d)
    await snapshot(client, a, days=-1, status=422)
    await snapshot(client, a, text=" ", status=422)
    await snapshot(client, a, check="failed", failure="Timeout", status=422)
    await snapshot(client, a, text="", check="failed", status=422)
    for price in (
        {"amount": 0, "currency": "USD", "period": "month"},
        {"amount": 5, "currency": "USD", "period": "free"},
        {"amount": 5, "currency": "usd", "period": "month"},
        {"amount": -5, "currency": "USD", "period": "month"},
    ):
        await snapshot(client, a, price=price, status=422)
    failed = await snapshot(client, a, text="", check="failed", failure="Timeout")
    assert failed["text"] is None
    body = {
        "snapshot_id": failed["id"],
        "task": "Export",
        "state": "unavailable",
        "quote": {"start": 0, "end": 1},
    }
    await fails(client.put("intel/features", json=body), 409, "failed_check")
    column = (await get(client, f"decisions/{d['id']}/matrix"))["columns"][2]
    assert column["snapshot"] is None and column["last_check"]["failure"] == "Timeout"


async def test_cells(client):
    d = await decision(client)
    a = await other_tool(client, d)
    p = await snapshot(client, a)
    url = "intel/features"
    await fails(
        client.put(url, json=cell(p, "Sync", "unavailable", "Export to CSV")),
        422,
        "absence_not_stated",
    )
    await fails(
        client.put(url, json=cell(p, "Sync", "observed", "Sync") | {"quote": None}),
        422,
        "quote_needed",
    )
    for quote in (
        {"start": 0, "end": 999},
        {"start": 9, "end": 9},
        {"start": 3, "end": 4},
    ):
        await fails(
            client.put(
                url, json=cell(p, "Sync", "observed", "Sync") | {"quote": quote}
            ),
            422,
        )
    await put(client, p, "Sync", "unavailable", "Sync is not available", "No")
    await put(client, p, " sync ", "observed", "Sync", "Yes")
    table = await get(client, f"decisions/{d['id']}/matrix")
    assert [(r["task"], r["cells"][2]["state"]) for r in table["rows"]] == [
        ("Sync", "observed")
    ]
    await put(client, p, "Export", "observed", "Export")
    tasks = f"intel/decisions/{d['id']}/tasks"
    await fails(
        client.patch(tasks, json={"from": "Sync", "to": "export"}), 409, "duplicate"
    )
    await ok(client.patch(tasks, json={"from": "sync", "to": "Sync files"}), 204)
    await fails(client.patch(tasks, json={"from": "sync", "to": "Other"}), 404)
    await ok(client.delete(tasks, params={"task": "EXPORT"}), 204)
    await ok(
        client.put(
            url,
            json={
                "snapshot_id": p["id"],
                "task": "Sync files",
                "state": "unknown",
                "text": "x",
            },
        )
    )
    row = (await get(client, f"decisions/{d['id']}/matrix"))["rows"]
    assert [
        (r["task"], r["cells"][2]["state"], r["cells"][2]["sources"]) for r in row
    ] == [("Sync files", "unknown", [])]


async def test_quote_counts_characters_not_bytes(client):
    d = await decision(client)
    page = "\U0001f600 \u0928\u092e\u0938\u094d\u0924\u0947 Export works"
    p = await snapshot(client, await other_tool(client, d), text=page)
    c = await put(client, p, "Export", "observed", "Export works", page=page)
    assert c["quote"]["text"] == "Export works"
    table = await get(client, f"decisions/{d['id']}/matrix")
    assert table["rows"][0]["cells"][2]["quote"] == c["quote"]


async def test_changes(client):
    d = await decision(client)
    a = await other_tool(client, d)
    old = await snapshot(
        client, a, days=9, price={"amount": 10, "currency": "USD", "period": "month"}
    )
    await put(client, old, "Sync", "unavailable", "Sync is not available")
    await snapshot(client, a, days=5, text="", check="failed", failure="Timeout")
    assert (await get(client, "changes", decision_id=d["id"]))["items"] == []
    page = PAGE.replace("Sync is not available", "Sync is included")
    new = await snapshot(
        client, a, text=page, price={"amount": 120, "currency": "USD", "period": "year"}
    )
    await put(client, new, "sync", "observed", "Sync is included", page=page)
    await put(
        client, new, "Export", "observed", "Export", page=page
    )  # unknown before, so no change
    found = (await get(client, "changes", decision_id=d["id"]))["items"]
    assert sorted(c["kind"] for c in found) == ["feature", "price", "text"]
    assert all(c["consequential"] and c["changes_decision"] is None for c in found)
    text = next(c for c in found if c["kind"] == "text")
    assert (text["before"]["text"], text["after"]["text"]) == (
        "Sync is not available.",
        "Sync is included.",
    )
    mark = f"intel/changes/{next(c for c in found if c['kind'] == 'feature')['id']}"
    assert (await ok(client.patch(mark, json={"changes_decision": True})))[
        "changes_decision"
    ] is True
    assert [
        w["kind"] for w in (await get(client, f"decisions/{d['id']}"))["warnings"]
    ] == ["change"]
    # The same page once more: nothing new, and the owner's answer stays.
    await snapshot(
        client,
        a,
        text=page + " ",
        price={"amount": 120, "currency": "USD", "period": "year"},
        page_version="2",
    )
    found = (await get(client, "changes", decision_id=d["id"]))["items"]
    assert [c["changes_decision"] for c in found].count(True) == 1
    await ok(client.patch(mark, json={"changes_decision": None}))
    assert (await get(client, f"decisions/{d['id']}"))["warnings"] == []


async def test_wrong_snapshot(client):
    d = await decision(client)
    a = await other_tool(client, d)
    wrong = await snapshot(client, a)
    await put(client, wrong, "Export", "observed", "Export")
    await fails(client.delete(f"intel/alternatives/{a['id']}"), 409, "has_sources")
    await ok(client.delete(f"intel/snapshots/{wrong['id']}"), 204)
    table = await get(client, f"decisions/{d['id']}/matrix")
    assert table["rows"] == [] and table["columns"][2]["last_check"] is None
    used = await snapshot(client, a)
    await memo(client, d)
    await fails(client.delete(f"intel/snapshots/{used['id']}"), 409, "in_use")
    assert (await get(client, f"decisions/{d['id']}/history"))["items"][1][
        "kind"
    ] == "corrected"


# Feedback


async def test_import_is_idempotent(client):
    d, other = await decision(client), await decision(client)
    key = str(uuid4())
    first = await add_feedback(client, d, import_id=key)
    again = await add_feedback(client, d, items=COPIES[:1], import_id=key)
    assert again["items"] == first["items"] and (again["added"], again["already"]) == (
        0,
        4,
    )
    body = {
        "import_id": key,
        "decision_id": other["id"],
        "items": [{"text": "x", "source": "y", "kind": "opinion"}],
    }
    await fails(client.post("intel/feedback", json=body), 409, "duplicate")
    # Two requests at once save one import.
    key = str(uuid4())
    both = await asyncio.gather(
        *(add_feedback(client, d, import_id=key) for _ in range(2))
    )
    assert sorted(b["added"] for b in both) == [0, 4]
    assert both[0]["counts"] == {"records": 8, "origins": 2, "denominator": None}


async def test_people_with_the_same_words_stay_apart(client):
    d = await decision(client)
    items = [
        {"text": "I need export", "author": n} for n in ("Anna Lee", "Bob Ray")
    ] + [{"text": "I need export"}]
    assert (await add_feedback(client, d, items))["counts"]["origins"] == 3


async def test_names_are_masked_before_saving(client):
    d = await decision(client)
    csv = f"text,author,url,date\nAnna Lee wrote to me: mail a.lee@example.org,Bob Ray,https://x.com/bobray/status/7,2026-11-02\n+91 98765 43210 is mine,Anna Lee,,\nlater,,,{TODAY + timedelta(days=3)}\n"
    p = await ok(
        client.post("intel/feedback/parse", json={"decision_id": d["id"], "csv": csv})
    )
    assert (await get(client, "feedback", decision_id=d["id"]))["items"] == []
    assert [x["reason"] for x in p["problems"]] == ["The date is in the future"]
    assert "Names can remain" in p["note"] and p["masked"] >= 4
    keep = (
        "text",
        "author_ref",
        "source",
        "url",
        "posted_on",
        "kind",
        "private",
        "counterexample",
    )
    done = await add_feedback(client, d, [{k: i[k] for k in keep} for i in p["items"]])
    raw = await add_feedback(
        client,
        d,
        [
            {
                "text": "Anna Lee says it fails",
                "author": "Anna Lee",
                "url": "https://x.com/annalee/status/9",
            }
        ],
    )
    assert raw["items"][0]["author_ref"] == done["items"][1]["author_ref"]
    async with engine.connect() as db:
        stored = str(await rows(db, "select * from intel.feedback_items"))
    for word in ("Anna", "Bob", "bobray", "annalee", "example.org", "98765"):
        assert word not in stored
    await fails(client.post("intel/feedback/parse", json={"decision_id": d["id"]}), 422)


async def test_parse_names_copies(client):
    d = await decision(client)
    saved = await add_feedback(client, d, COPIES[:1])
    text = f"It loses my text {POST}\n\nIt loses my text\n\nA new point"
    items = (
        await ok(
            client.post(
                "intel/feedback/parse", json={"decision_id": d["id"], "text": text}
            )
        )
    )["items"]
    assert [i["same_origin_as"] for i in items] == [saved["items"][0]["id"], None, None]
    assert [i["duplicate_of"] for i in items] == [None, None, None]
    twice = "text,author,url\nSlow,Anna Lee,https://a.example/1\nslow!,Anna Lee,https://a.example/1\n"
    items = (
        await ok(
            client.post(
                "intel/feedback/parse", json={"decision_id": d["id"], "csv": twice}
            )
        )
    )["items"]
    assert [i["duplicate_of"] for i in items] == [None, "line 2"]


async def test_denominator_needs_one_group(client):
    d = await decision(client)
    await add_feedback(client, d, COPIES[:1], asked={"group": "Beta list", "of": 40})
    same = await add_feedback(
        client, d, COPIES[3:], asked={"group": "beta  LIST", "of": 40}
    )
    assert same["counts"]["denominator"] == {"n": 2, "of": 40, "group": "Beta list"}
    other = await add_feedback(
        client, d, [{"text": "Third"}], asked={"group": "Friends", "of": 5}
    )
    assert other["counts"]["denominator"] is None
    assert (await get(client, "feedback", decision_id=d["id"]))["counts"][
        "denominator"
    ] is None


async def test_feedback_list_and_corrections(client):
    d = await decision(client)
    old = str(TODAY - timedelta(days=366))
    await add_feedback(
        client,
        d,
        [
            COPIES[0] | {"posted_on": old},
            COPIES[3] | {"posted_on": str(TODAY)},
            {"text": "I use it daily", "kind": "usage", "counterexample": True},
        ],
    )
    page = await get(client, "feedback", decision_id=d["id"], limit=2)
    assert (
        len(page["items"]) == 2
        and page["next_cursor"] == "2"
        and page["counts"]["records"] == 3
    )
    assert [
        i["stale"]
        for i in (await get(client, "feedback", decision_id=d["id"]))["items"]
    ] == [True, False, None]
    some = await get(client, "feedback", decision_id=d["id"], kind="usage")
    assert some["counts"] == {"records": 1, "origins": 1, "denominator": None}
    item = some["items"][0]
    item = await patch(client, "feedback", item, kind="opinion", private=True)
    assert (item["kind"], item["private"], item["counterexample"]) == (
        "opinion",
        True,
        True,
    )
    await ok(client.delete(f"intel/feedback/{item['id']}"), 204)
    assert (await get(client, "feedback", decision_id=d["id"]))["counts"][
        "records"
    ] == 2
    assert [
        h["kind"]
        for h in (await get(client, f"decisions/{d['id']}/history"))["items"][:2]
    ] == ["corrected"] * 2


async def test_merge_split_and_undo_origins(client):
    d = await decision(client)
    ids = [i["id"] for i in (await add_feedback(client, d))["items"]]

    async def groups():
        found = (await get(client, "origins", decision_id=d["id"]))["items"]
        return sorted(sorted(ids.index(i) for i in g["item_ids"]) for g in found)

    assert await groups() == [[0, 1, 2], [3]]
    url = "intel/origins/"
    # Merging one copy takes its whole origin along.
    done = await ok(
        client.post(
            url + "merge", json={"item_ids": [ids[1], ids[3]], "reason": "Same person"}
        )
    )
    assert [(g["by"], g["reason"]) for g in done["items"]] == [("owner", "Same person")]
    await fails(
        client.post(url + "merge", json={"item_ids": ids[:2], "reason": "x"}), 409
    )
    await fails(client.post(url + "split", json={"item_ids": ids}), 409)
    await ok(client.post(url + "split", json={"item_ids": [ids[0]]}))
    assert await groups() == [[0], [1, 2, 3]]
    # A new copy does not change what the owner decided.
    ids += [i["id"] for i in (await add_feedback(client, d, COPIES[:1]))["items"]]
    assert await groups() == [[0, 4], [1, 2, 3]]
    back = await ok(client.post(url + "undo", json={"decision_id": d["id"]}))
    assert back["undone"].startswith("Split") and back["can_undo"]
    back = await ok(client.post(url + "undo", json={"decision_id": d["id"]}))
    assert back["undone"] == "Merge: Same person" and not back["can_undo"]
    assert [0, 1, 2] in [[i for i in g if i < 4] for g in await groups()]
    assert (await ok(client.post(url + "undo", json={"decision_id": d["id"]})))[
        "undone"
    ] is None
    other = await decision(client)
    alien = (await add_feedback(client, other, [{"text": "x"}]))["items"][0]["id"]
    await fails(
        client.post(url + "merge", json={"item_ids": [ids[0], alien], "reason": "x"}),
        422,
    )


async def test_clusters(client):
    d = await decision(client)
    ids = [
        i["id"]
        for i in (
            await add_feedback(
                client, d, [*COPIES, {"text": "Never lost any", "counterexample": True}]
            )
        )["items"]
    ]
    body = {"decision_id": d["id"], "task": "Write", "trigger": "Long text"}
    a = await ok(
        client.post("intel/clusters", json=body | {"item_ids": [*ids[:3], ids[4]]})
    )
    assert a["counts"]["records"] == 4 and a["counts"]["origins"] == 2
    assert (a["trigger"], a["counterexamples"], a["by_kind"]["complaint"]) == (
        "Long text",
        1,
        4,
    )
    await fails(
        client.post("intel/clusters", json=body | {"item_ids": [ids[0]]}),
        409,
        "in_cluster",
    )
    b = await ok(
        client.post(
            "intel/clusters", json=body | {"task": "Save", "item_ids": [ids[3]]}
        )
    )

    async def state():
        found = (await get(client, "clusters", decision_id=d["id"]))["items"]
        return {c["task"]: sorted(ids.index(i) for i in c["item_ids"]) for c in found}

    start = await state()
    await ok(client.post(f"intel/clusters/{a['id']}/merge", json={"other_id": b["id"]}))
    assert await state() == {"Write": [0, 1, 2, 3, 4]}
    await fails(
        client.patch(f"intel/clusters/{b['id']}", json={"version": b["version"] + 1}),
        404,
    )
    await ok(
        client.post(
            f"intel/clusters/{a['id']}/split",
            json={"item_ids": ids[:2], "task": "Copy"},
        )
    )
    assert await state() == {"Write": [2, 3, 4], "Copy": [0, 1]}
    await ok(client.post("intel/clusters/undo", json={"decision_id": d["id"]}))
    back = await ok(client.post("intel/clusters/undo", json={"decision_id": d["id"]}))
    assert back["undone"] == "Merge: Save" and await state() == start
    a = next(c for c in back["items"] if c["id"] == a["id"])
    await patch(
        client, "clusters", a, item_ids=[ids[0], ids[3]]
    )  # moves 3, leaves out the others
    assert await state() == {"Write": [0, 3], "Save": []}
    await ok(client.delete(f"intel/clusters/{a['id']}"), 204)
    assert (await get(client, "feedback", decision_id=d["id"]))["counts"][
        "records"
    ] == 5


async def test_undo_leaves_what_the_owner_moved_since(client):
    d = await decision(client)
    ids = [i["id"] for i in (await add_feedback(client, d))["items"]]
    body = {"decision_id": d["id"], "task": "A"}
    a = await ok(client.post("intel/clusters", json=body | {"item_ids": ids}))
    await ok(
        client.post(
            f"intel/clusters/{a['id']}/split", json={"item_ids": ids[:2], "task": "B"}
        )
    )
    c = await ok(client.post("intel/clusters", json=body | {"task": "C"}))
    await patch(client, "clusters", c, item_ids=[ids[0]])
    back = await ok(client.post("intel/clusters/undo", json={"decision_id": d["id"]}))
    assert {x["task"]: len(x["item_ids"]) for x in back["items"]} == {"A": 3, "C": 1}


# Memos


async def test_memo_without_evidence_and_with_claims(client):
    d = await decision(client)
    m = await memo(client, d)
    assert m["leads_with"] == "No credible evidence yet"
    guess = await add_evidence(client, d, strength="guess")
    assert (await memo(client, d, evidence_ids=[guess["id"]]))["leads_with"]
    text = await content(client, await ok(client.post(f"intel/memos/{m['id']}/export")))
    assert text.index("No credible evidence yet") < text.index("Recommendation")
    bold = MEMO | {"best_for": "It is real. Most users will pay for it."}
    error = await fails(
        client.post(f"intel/decisions/{d['id']}/memos", json=bold),
        422,
        "unsupported_demand",
    )
    assert error["details"]["items"] == [
        {"field": "best_for", "sentence": "Most users will pay for it."}
    ]
    m = await memo(client, d, best_for=bold["best_for"], confirm_unsupported=True)
    assert m["number"] == 3 and len(m["unsupported"]) == 1
    text = await content(client, await ok(client.post(f"intel/memos/{m['id']}/export")))
    assert "**Not supported by the evidence:**\n- Most users will pay for it." in text
    await fails(
        client.post(
            f"intel/decisions/{d['id']}/memos",
            json=MEMO | {"evidence_ids": [str(uuid4())]},
        ),
        422,
    )


@pytest.mark.parametrize(
    ("change", "reason"),
    [
        ("brief", "The question or its limits changed"),
        ("evidence", "The evidence changed"),
        ("feedback", "The feedback changed"),
        ("matrix", "The comparison changed"),
        ("estimate", "The estimate changed"),
    ],
)
async def test_memo_gets_stale(client, change, reason):
    d = await decision(client)
    await add_evidence(client, d)
    a = await other_tool(client, d)
    m = await memo(client, d)
    await ok(
        client.post(
            f"intel/decisions/{d['id']}/decide",
            json={"recommendation": "defer", "reason": "x", "wrong_if": "y"},
        )
    )
    d = await ok(client.post(f"intel/decisions/{d['id']}/reopen", json={"reason": "x"}))
    assert not (await get(client, f"memos/{m['id']}"))[
        "stale"
    ]  # deciding changes no basis
    span = {"low": 1, "high": 1}
    if change == "brief":
        await patch(client, "decisions", d, hours_ceiling=3)
    elif change == "evidence":
        await add_evidence(client, d, title="More")
    elif change == "feedback":
        await add_feedback(client, d)
    elif change == "matrix":
        await snapshot(client, a)
    else:
        await ok(
            client.post(
                f"intel/decisions/{d['id']}/estimate",
                json={
                    "build_hours": span,
                    "saved_per_week": span,
                    "upkeep_per_week": span,
                },
            )
        )
    found = (await get(client, f"decisions/{d['id']}/memos"))["items"][0]
    assert (
        found["stale"]
        and found["stale_reasons"] == [reason]
        and found["sha256"] == m["sha256"]
    )


# Trials


async def test_trial_locks(client):
    d = await decision(client)
    t = await ok(
        client.post(
            "intel/trials", json={"decision_id": d["id"], "claim": "It fails weekly"}
        )
    )
    error = await fails(
        client.patch(
            f"intel/trials/{t['id']}", json={"version": 1, "status": "running"}
        ),
        422,
    )
    assert error["details"]["fields"] == [
        "unit",
        "hours_cap",
        "success_if",
        "stop_if",
        "if_success",
        "if_failure",
        "prediction",
    ]
    full = {
        "unit": "Losses",
        "hours_cap": 2,
        "success_if": "3",
        "stop_if": "0",
        "if_success": "Build",
        "if_failure": "Stop",
        "prediction": "2",
    }
    path = f"intel/trials/{t['id']}"
    await fails(
        client.patch(path, json={"version": 1, "status": "closed"} | full),
        409,
        "invalid_state",
    )
    await fails(client.patch(path, json={"version": 1, "outcome": "success"}), 422)
    t = await patch(client, "trials", t, status="running", **full)
    assert t["started_on"] == str(TODAY)
    for change in (
        {"prediction": "9"},
        {"success_if": "1"},
        {"claim": "x"},
        {"hours_cap": 9},
    ):
        await fails(
            client.patch(path, json={"version": t["version"]} | change), 409, "locked"
        )
    await fails(
        client.patch(path, json={"version": t["version"], "status": "proposed"}), 409
    )
    await fails(
        client.patch(
            path,
            json={"version": t["version"], "status": "closed", "outcome": "success"},
        ),
        422,
    )
    t = await patch(
        client,
        "trials",
        t,
        status="closed",
        outcome="inconclusive",
        result="1",
        owner_decision="Wait",
    )
    await fails(
        client.patch(path, json={"version": t["version"], "result": "5"}), 409, "locked"
    )
    u = await ok(
        client.post("intel/trials", json={"decision_id": d["id"], "claim": "x"})
    )
    u = await patch(client, "trials", u, status="abandoned")
    await fails(
        client.patch(
            f"intel/trials/{u['id']}",
            json={"version": u["version"], "status": "running"} | full,
        ),
        409,
        "locked",
    )


# The database keeps the rules too


@pytest.mark.parametrize(
    "sql",
    [
        "update intel.decisions set hypothesis='x'",
        "update intel.decisions set hypothesis_locked_at=null",
        "update intel.decisions set market=1",
        "update intel.decisions set status='decided'",
        "update intel.decision_history set data='{}'",
        "update intel.plan_snapshots set text='x'",
        "update intel.memos set body='{}'",
        "update intel.observed_features set quote_start=null,quote_end=null",
        "update intel.trials set prediction='x'",
        "update intel.trials set status='closed',closed_on=started_on",
        "delete from intel.plan_snapshots",
        "insert into intel.alternatives(decision_id,name,kind) select id,'x','nothing' from intel.decisions",
        "update intel.alternative_names set key='same'",
        "insert into intel.memberships(decision_id,cluster_id,item_id) select decision_id,cluster_id,item_id from intel.memberships",
    ],
)
async def test_constraints(client, sql):
    d = await decision(client)
    p = await snapshot(client, await other_tool(client, d))
    await put(client, p, "Export", "observed", "Export")
    ids = [i["id"] for i in (await add_feedback(client, d))["items"]]
    await ok(
        client.post(
            "intel/clusters",
            json={"decision_id": d["id"], "task": "A", "item_ids": ids},
        )
    )
    await memo(client, d)
    full = {
        "unit": "a",
        "hours_cap": 2,
        "success_if": "3",
        "stop_if": "0",
        "if_success": "b",
        "if_failure": "c",
        "prediction": "2",
    }
    t = await ok(
        client.post("intel/trials", json={"decision_id": d["id"], "claim": "x"} | full)
    )
    await patch(client, "trials", t, status="running")
    with pytest.raises(IntegrityError):
        async with engine.begin() as db:
            await execute(db, sql)


# Privacy


async def test_private_records_stay_here(client):
    d = await decision(client)
    hidden = await add_evidence(
        client, d, title=f"{MARK} title", excerpt=f"{MARK} note", private=True
    )
    await add_evidence(client, d)
    await add_feedback(
        client,
        d,
        [{"text": f"{MARK} complaint", "private": True}, {"text": "Open point"}],
    )
    await ok(client.post("intel/clusters", json={"decision_id": d["id"], "task": "A"}))
    m = await memo(client, d, evidence_ids=[hidden["id"]])
    assert m["evidence"][0]["title"] == f"{MARK} title"  # RADAR itself shows it
    file = await ok(client.post(f"intel/memos/{m['id']}/export"))
    h = await ok(client.post(f"intel/memos/{m['id']}/share", json={"to": "helm"}))
    texts = [await content(client, file), await content(client, h["artifact_ids"][0])]
    assert (
        "1 private or deleted items are not shown" in texts[0]
        and "1 of them private" in texts[1]
    )
    async with engine.connect() as db:
        texts += [
            str(await context.read_decision(d["id"], db)),
            str(await context.read_memo(m["id"], db)),
            str(await context.read_feedback(d["id"], db)),
            str(await context.read_decisions(None, db)),
            str(await rows(db, "select basis from intel.memos")),
        ]
    assert "Open point" in texts[4] and "'left_out': 1" in texts[4]
    run = await ok(
        client.post(f"intel/decisions/{d['id']}/suggest", json={"part": "clusters"}),
        202,
    )
    await work()
    texts += [
        str(await ok(client.get(p)))
        for p in (
            "activity",
            "home",
            "runs",
            "approvals",
            "search?q=Zanz",
            f"runs/{run['run']['id']}",
        )
    ]
    assert not [i for i, t in enumerate(texts) if MARK in t]
    assert "rewrite tool" not in str(
        [await ok(client.get(p)) for p in ("activity", "home", "approvals")]
    )
    await ok(client.delete(f"intel/evidence/{hidden['id']}"), 204)
    assert (await get(client, f"memos/{m['id']}"))["evidence"][0][
        "title"
    ] == "Deleted private item"


async def test_secrets_are_masked_on_the_way_out(client):
    key = "sk-" + "a1B2c3D4" * 4
    d = await decision(client, situation=f"Key {key}")
    m = await memo(client, d, best_for=f"With {key} | it | works\n# Title")
    for path in ("export", "share"):
        r = await ok(
            client.post(
                f"intel/memos/{m['id']}/{path}",
                json={"to": "helm", "note": key} if path == "share" else None,
            )
        )
        text = await content(client, r["artifact_ids"][0] if path == "share" else r)
        assert key not in text + str(r) and "\n# Title" not in text
    async with engine.connect() as db:
        assert key not in str(
            [
                await context.read_decision(d["id"], db),
                await context.read_memo(m["id"], db),
            ]
        )


async def test_hints_on_home(client):
    hints = [
        a
        for a in (await ok(client.get("home")))["next_actions"]
        if a["agent"] == "radar"
    ]
    assert [h["title"] for h in hints] == ["Write down a decision"]
    await decision(client, decide_by=str(TODAY))
    hints = [
        a
        for a in (await ok(client.get("home")))["next_actions"]
        if a["agent"] == "radar"
    ]
    assert [h["title"] for h in hints] == ["Decide"]


async def test_rejected_handoff_stays_out(client):
    async with engine.begin() as db:
        shared = await artifact(db, "prism", "review", "A", "x", None)
    h = await ok(
        client.post(
            "handoffs",
            json={
                "to": "radar",
                "intent": "share",
                "artifact_ids": [str(shared["id"])],
                "expected_output": "x",
            },
        )
    )
    await approve(client, h, "reject")
    assert (await get(client, "inbox"))["items"] == []


# Suggestions


async def start(client, d, part):
    return (
        await ok(
            client.post(f"intel/decisions/{d['id']}/suggest", json={"part": part}), 202
        )
    )["suggestion"]["id"]


async def test_mock_suggestions(client):
    d = await decision(client)
    await fails(
        client.post(f"intel/decisions/{d['id']}/suggest", json={"part": "clusters"}),
        409,
    )
    await add_feedback(client, d)
    for part in ("memo", "trial", "clusters"):
        id = await start(client, d, part)
        assert (await get(client, f"suggestions/{id}"))["status"] == "generating"
        assert (await work())["status"] == "succeeded"
        g = await get(client, f"suggestions/{id}")
        assert (
            g["status"] == "ready" and g["is_mock"] and g["items"] and g["dropped"] == 0
        )
        vote = f"intel/suggestions/{id}/items/{g['items'][0]['id']}"
        g = await ok(client.post(vote, json={"decision": "accept"}))
        assert g["items"][0]["decision"] == "accept"
        await fails(client.post(vote, json={"decision": "accept"}), 409)
    assert len((await get(client, "trials", decision_id=d["id"]))["items"]) == 1
    assert len((await get(client, "clusters", decision_id=d["id"]))["items"]) == 1
    assert (await get(client, f"decisions/{d['id']}/memos"))["items"] == []


async def real_model(client, monkeypatch, replies):
    """A provider that answers with these texts. No network."""
    async with engine.begin() as db:
        await execute(db, "update core.providers set enabled=true where id='ollama'")
        await execute(
            db, "update core.model_profiles set provider='ollama',model='test'"
        )
    seen = []

    async def allowed(*_):
        return True

    async def complete(profile, messages, maximum):
        seen.append(messages)
        return json.dumps(replies.pop(0)), Usage(
            calls=1, input_tokens=5, output_tokens=5, cost_usd=0
        )

    monkeypatch.setattr(assist, "allowed", allowed)
    monkeypatch.setattr(assist, "complete", complete)
    return seen


async def test_model_proposals_are_checked(client, monkeypatch):
    d = await decision(client)
    await add_evidence(client, d, title=f"{MARK}", private=True)
    await add_feedback(client, d, [*COPIES, {"text": f"{MARK} point", "private": True}])
    good = {
        "field": "best_against",
        "value": "The export already exists.",
        "reason": "From the docs",
    }
    bad = [
        {"field": "best_for", "value": "Most users will pay.", "reason": "x"},
        {"field": "wrong_if", "value": "It happens 77 times.", "reason": "x"},
        {"field": "status", "value": "decided", "reason": "x"},
        {"field": "stop_rule", "value": "Stop soon"},
        good | {"value": "Twice"},
    ]
    seen = await real_model(client, monkeypatch, [{"items": [good, *bad]}])
    id = await start(client, d, "memo")
    assert (await work())["status"] == "succeeded"
    g = await get(client, f"suggestions/{id}")
    assert [i["after"] for i in g["items"]] == [
        {"field": "best_against", "value": "The export already exists."}
    ]
    assert g["dropped"] == 5 and not g["is_mock"]
    assert MARK not in str(seen) and "It loses my text" in str(seen)


async def test_failed_suggestion_gives_a_fixed_reason(client, monkeypatch):
    d = await decision(client)
    await add_feedback(client, d)
    await real_model(
        client,
        monkeypatch,
        [
            {"items": [{"task": MARK, "item_ids": [str(uuid4())], "reason": "x"}]},
            {"x": MARK},
        ],
    )
    id = await start(client, d, "clusters")
    assert (await work())["status"] == "failed"
    g = await get(client, f"suggestions/{id}")
    assert (
        g["status"] == "failed"
        and g["reason"] == "The model returned no valid suggestions."
    )
    assert MARK not in str(g) + str(await ok(client.get("runs")))


async def test_demo_is_labelled_and_removable(client):
    mine = await decision(client)
    for _ in range(2):
        async with engine.begin() as db:
            await demo.seed_demo(db)
    d = next(x for x in (await get(client, "decisions"))["items"] if x["is_demo"])
    assert (d["counts"]["records"], d["counts"]["origins"]) == (4, 2)
    await snapshot(client, await other_tool(client, d))
    text = await content(
        client,
        await ok(client.post(f"intel/memos/{(await memo(client, d))['id']}/export")),
    )
    assert "Synthetic demo data" in text
    async with engine.begin() as db:
        await demo.clear_demo(db)
    assert [x["id"] for x in (await get(client, "decisions"))["items"]] == [mine["id"]]


async def test_a_full_import_is_fast(client):
    d = await decision(client)
    items = [
        {"text": f"Point {i}", "author": f"Name{i} Last{i}", "url": POST}
        for i in range(2000)
    ]
    begin = time.perf_counter()
    assert (await add_feedback(client, d, items))["counts"]["origins"] == 2000
    await get(client, "feedback", decision_id=d["id"])
    await get(client, "origins", decision_id=d["id"])
    assert time.perf_counter() - begin < 8


def test_every_path_and_name():
    spec = app.openapi()
    assert not [n for n in spec["components"]["schemas"] if "__" in n]
    assert suggest.TASKS.keys() == {"memo", "trial", "clusters"}
    assert date.min < TODAY
