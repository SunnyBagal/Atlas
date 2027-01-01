"""LOOM through the API on a real database. All records here are synthetic."""

import asyncio
import json
from datetime import timedelta
from typing import get_args
from uuid import uuid4

import pytest
from sqlalchemy.exc import IntegrityError

from atlas import worker
from atlas.agents.loom import paths, runs
from atlas.agents.plugin import plugins
from atlas.core import assist, chat, discovery
from atlas.core.db import engine, execute, now, one, rows
from atlas.core.jobs import claim, enqueue
from atlas.core.models import Usage
from atlas.core.records import artifact
from atlas.main import app
from atlas.seed import seed

A = "architect/"
MARK = "Zanzibar"
REASON = {"without_evaluation_reason": "Synthetic reason"}
GOOD = '{"summary":"done"}'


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


async def sql(query, **values):
    async with engine.begin() as db:
        return (
            await rows(db, query, **values)
            if "returning" in query or query.startswith("select")
            else await execute(db, query, **values)
        )


async def take():
    async with engine.begin() as db:
        return await claim(db)


async def work(run=None):
    job = await take()
    assert run is None or str(job["run_id"]) == run["id"]
    await worker.process(job)


async def versions(c, agent="signal"):
    return (await ok(c.get(A + f"revisions?agent={agent}")))["items"]


async def in_use(c, agent="signal"):
    return next(r for r in await versions(c, agent) if r["status"] == "active")


async def draft(c, agent="signal", **change):
    used = await in_use(c, agent)
    r = await ok(c.post(A + "revisions", json={"agent": agent, "from_id": used["id"]}))
    if change:
        body = change | {"expected_sha256": r["sha256"]}
        r = await ok(c.patch(A + f"revisions/{r['id']}", json=body))
    return r


async def ask_for(c, r, **body):
    return await ok(c.post(A + f"revisions/{r['id']}/request", json=body or REASON))


def decision(c, approval, decision="approve"):
    return c.post(
        f"approvals/{approval['id']}/decision",
        json={"decision": decision, "payload_hash": approval["payload_hash"]},
    )


async def promote(c, agent="signal", **change):
    r = await draft(c, agent, **change)
    await ok(decision(c, await ask_for(c, r)))
    return await in_use(c, agent)


async def rollback(c, to, used, status=200, code=None):
    body = {
        "to_revision_id": to["id"],
        "expected_active_id": used["id"],
        "reason": "Synthetic return",
    }
    url = A + f"agents/{used['agent']}/rollback"
    if status != 200:
        return await fails(c.post(url, json=body), status, code)
    return await ok(c.post(url, json=body))


async def talk(c, agent="signal", text="Synthetic question"):
    s = await ok(c.post(f"agents/{agent}/sessions"))
    turn = await ok(c.post(f"sessions/{s['id']}/messages", json={"content": text}), 202)
    return turn["run"]


async def run_of(c, run):
    return await ok(c.get("runs/" + run["id"]))


async def trace_of(c, run):
    return await ok(c.get(A + "traces/" + run["id"]))


def model(monkeypatch, *replies):
    """Each reply is a text, an error or a function that is awaited first. The last
    one repeats. Returns the system text of every call."""
    seen, left = [], list(replies)

    async def complete(profile, messages, maximum):
        seen.append(messages[0]["content"])
        reply = left.pop(0) if len(left) > 1 else left[0]
        if callable(reply) and not isinstance(reply, type):
            reply = await reply()
        if isinstance(reply, BaseException):
            raise reply
        return reply, Usage(calls=1, input_tokens=10, output_tokens=5)

    monkeypatch.setattr(chat, "complete", complete)
    monkeypatch.setattr(assist, "complete", complete)
    return seen


async def compared(c, a, b, regress=False):
    """A real LENS comparison of two versions on synthetic cases."""
    lines = [
        json.dumps(
            {
                "id": f"c{i}",
                "expected": 1,
                "a": 1 if regress else 0,
                "b": int(not regress),
            }
        )
        for i in range(40)
    ]
    data = {
        "name": "Synthetic",
        "origin": "synthetic",
        "format": "jsonl",
        "content": "\n".join(lines),
    }
    d = await ok(c.post("eval/datasets", json=data))
    k = await ok(
        c.post(
            "eval/contracts",
            json={"name": "Synthetic", "max_regressions": 0, "critical_case_ids": []},
        )
    )
    await ok(c.post(f"eval/contracts/{k['id']}/lock"))
    run = await ok(
        c.post(
            "eval/runs",
            json={
                "contract_id": k["id"],
                "dataset_version_id": d["versions"][0]["id"],
                "a": {"label": "In use", "config": {"revision_sha256": a}},
                "b": {"label": "Draft", "config": {"revision_sha256": b}},
                "kind": "replay",
            },
        ),
        202,
    )
    await work()
    return (await ok(c.get(f"eval/runs/{run['id']}")))["comparison_id"]


async def report(c, r, verdict="pass"):
    async with engine.begin() as db:
        a = await artifact(db, "lens", "report", "Synthetic report", "x", None)
    body = {"report_artifact_id": str(a["id"]), "verdict": verdict}
    return await ok(c.post(A + f"revisions/{r['id']}/evaluation", json=body))


# The chain of phase 6


async def test_the_chain(client, monkeypatch):
    c = client
    first = await in_use(c)
    assert first["number"] == 1 and first["created_by"] == "seed"
    model(monkeypatch, "no json")
    failed = await talk(c, text=MARK)
    await work(failed)
    t = await trace_of(c, failed)
    assert t["run"]["status"] == "failed" and t["failure"] == "invalid_output"
    assert [x["state"] for x in t["spans"] if x["label"] == assist.CHECK] == [
        "failed"
    ] * 2
    assert t["repeated"] == [{"label": assist.CALL, "count": 2}]
    assert t["revision_number"] == 1
    label = {"run_id": failed["id"], "failure": "invalid_output", "note": "No JSON"}
    await ok(c.post(A + "labels", json=label))
    p = await ok(
        c.post(
            A + "proposals",
            json={
                "agent": "signal",
                "diagnosis": "No JSON",
                "prediction": "JSON at the first try",
                "failure_run_ids": [failed["id"]],
            },
        )
    )
    assert p["note"] is None
    d = await draft(c, prompt=first["prompt"] + "\nALWAYS JSON")
    await ok(
        c.patch(A + f"proposals/{p['id']}", json={"version": 1, "revision_id": d["id"]})
    )
    diff = await ok(c.get(A + f"diff?a={first['id']}&b={d['id']}"))
    assert (
        "".join(x["text"] for x in diff["prompt"] if x["kind"] != "old") == d["prompt"]
    )
    assert diff["permission_changes"] == diff["budget_change"] == diff["settings"] == []

    await fails(
        c.post(A + f"revisions/{d['id']}/request", json={}), 409, "not_evaluated"
    )
    wrong = await compared(c, d["sha256"], first["sha256"])
    url = A + f"revisions/{d['id']}/evaluation"
    await fails(c.post(url, json={"comparison_id": wrong}), 422, "other_revision")
    right = await compared(c, first["sha256"], d["sha256"])
    d = await ok(c.post(url, json={"comparison_id": right}))
    assert d["status"] == "evaluated" and d["blockers"] == []
    assert d["evaluation"]["verdict"] == "pass" and d["evaluation"]["covers_revision"]
    found = await ok(c.get(A + f"revisions/{d['id']}/evaluations"))
    assert {i["comparison_id"]: i["covers_revision"] for i in found["items"]} == {
        right: True,
        wrong: False,
    }
    assert len(found["linked"]) == 1

    seen = model(monkeypatch, GOOD)
    before = await talk(c)
    approval = await ask_for(c, d)
    assert approval["preview"]["applies_to"] == "Changes the chat only"
    assert "warning" not in approval["preview"]
    await work(before)
    assert "ALWAYS JSON" not in seen[-1]  # A request alone changes nothing.

    # One run has started, its worker is gone; one waits. Both keep the old version.
    started, waiting = await talk(c), await talk(c)
    assert str((await take())["run_id"]) == started["id"]
    await ok(decision(c, approval))
    after = await talk(c)
    x = (await ok(c.get(A + "releases?agent=signal")))["items"][0]
    assert x["running_on_old"] == 2 and x["kind"] == "promotion"
    assert (x["from"]["number"], x["to"]["number"]) == (1, 2)
    await sql(
        "update core.jobs set lease_until=now()-interval '1 minute' where lease_id is not null"
    )
    await engine.dispose()
    for run, number in ((started, 1), (waiting, 1), (after, 2)):
        await work(run)
        assert ("ALWAYS JSON" in seen[-1]) == (number == 2)
        t = await trace_of(c, run)
        assert t["revision_number"] == number and t["run"]["status"] == "succeeded"

    back = await rollback(c, first, d)
    assert back["kind"] == "rollback" and back["evaluation"] is None
    last = await talk(c)
    await work(last)
    assert "ALWAYS JSON" not in seen[-1]
    assert (await run_of(c, last))["revision_id"] == first["id"]
    p = await ok(
        c.patch(
            A + f"proposals/{p['id']}",
            json={"version": 2, "status": "tested", "result": "It worked"},
        )
    )
    p = await ok(
        c.patch(
            A + f"proposals/{p['id']}",
            json={"version": 3, "status": "accepted", "decision": "change"},
        )
    )
    await fails(
        c.patch(A + f"proposals/{p['id']}", json={"version": 4, "change": "x"}),
        409,
        "locked",
    )


async def drafted(c, title="Parser notes"):
    idea = await ok(
        c.post(
            "content/ideas",
            json={"title": title, "note": "The parser failed on long files."},
        )
    )
    return (
        await ok(
            c.post(f"content/ideas/{idea['id']}/drafts", json={"format": "post"}), 202
        )
    )["run"]


async def test_a_budget_reaches_a_signal_draft(client, monkeypatch):
    c = client
    await sql(
        "update core.model_profiles set provider='ollama',model='synthetic',version=2"
    )
    seen = model(monkeypatch, "no json")
    await work(await drafted(c))
    assert len(seen) == 2
    budget = {"max_calls": 1, "max_tokens": 9000, "timeout_s": 33}
    old = await in_use(c)
    earlier = await drafted(c, "Early notes")
    used = await promote(c, budget=budget)
    await work(earlier)  # It was queued before, so it keeps its two calls.
    assert len(seen) == 4 and (await trace_of(c, earlier))["revision_number"] == 1
    run = await drafted(c, "Other notes")
    job = await take()
    assert job["timeout_s"] == 33
    await worker.process(job)
    assert len(seen) == 5
    t = await trace_of(c, run)
    assert t["failure"] == "invalid_output" and t["revision_number"] == 2
    shown = await ok(c.get("agents/signal"))
    assert shown["budget"] == budget
    await rollback(c, old, used)
    # A retry is a new run on what is in use now, also when a hook makes it.
    again = await ok(c.post(f"runs/{run['id']}/retry"))
    assert again["revision_id"] == old["id"] and again["parent_run_id"] == run["id"]
    assert (await take())["timeout_s"] == 120


async def test_every_retry_uses_the_version_in_use(client, monkeypatch):
    """A hook may pass the whole old run as the profile, its revision included."""
    c = client
    run = await talk(c)
    old = await run_of(c, run)
    await ok(c.post(f"runs/{run['id']}/cancel"))
    used = await promote(c, prompt="New prompt")

    async def hook(db, old, payload, timeout):
        return await enqueue(
            db, "signal", "chat", old["title"], payload, timeout, old["id"], old
        )

    monkeypatch.setitem(plugins()["signal"].retries, "chat", hook)
    again = await ok(c.post(f"runs/{run['id']}/retry"))
    assert old["revision_id"] != used["id"] == again["revision_id"]
    job = await take()
    assert "revision_id" not in job["payload"]["profile"] and job["timeout_s"] == 120


# Promotion


async def test_two_approvals_at_the_same_moment(client):
    c = client
    drafts = [await draft(c, prompt=f"Prompt {i}") for i in range(4)]
    asked = [await ask_for(c, r) for r in drafts]
    got = await asyncio.gather(*(decision(c, a) for a in asked), decision(c, asked[0]))
    assert sorted(r.status_code for r in got) == [200, 409, 409, 409, 409]
    found = await versions(c)
    assert sum(r["status"] == "active" for r in found) == 1
    assert [r["status"] for r in found if r["number"] > 1].count("draft") == 3
    assert len((await ok(c.get(A + "releases")))["items"]) == 1
    states = [a["status"] for a in (await ok(c.get("approvals")))["items"]]
    assert sorted(states) == ["approved", "expired", "expired", "expired"]


async def test_approval_against_rollback_at_the_same_moment(client):
    c = client
    first = await in_use(c)
    second = await promote(c, prompt="Second")
    approval = await ask_for(c, await draft(c, prompt="Third"))
    body = {
        "to_revision_id": first["id"],
        "expected_active_id": second["id"],
        "reason": "x",
    }
    got = await asyncio.gather(
        decision(c, approval), c.post(A + "agents/signal/rollback", json=body)
    )
    assert sorted(r.status_code for r in got) == [200, 409]
    assert sum(r["status"] == "active" for r in await versions(c)) == 1


@pytest.mark.parametrize(
    "change", ["active", "active, no evaluation", "model", "tool", "evaluation"]
)
async def test_a_stale_approval_changes_nothing_and_closes(client, change):
    c = client
    r = await draft(c, prompt="Mine")
    if change != "active, no evaluation":
        r = await report(c, r)
    approval = await ask_for(c, r)
    if change.startswith("active"):
        await promote(c, prompt="Other")
    elif change == "model":
        await sql(
            "update core.model_profiles set model='other' where profile='balanced'"
        )
    elif change == "tool":
        await sql(
            "update core.agents set manifest=jsonb_set(manifest,'{tools}','[]') where slug='signal'"
        )
    else:
        await sql(
            """insert into architect.evaluations(agent,revision_id,sha256,baseline_id,verdict,kind,report_artifact_id,report_sha256,title)
        select agent,revision_id,sha256,baseline_id,'blocked',kind,report_artifact_id,report_sha256,title from architect.evaluations"""
        )
    used = await in_use(c)
    error = await fails(decision(c, approval), 409, "stale")
    assert "Nothing was changed" in error["message"]
    assert (await ok(c.get("approvals")))["items"][-1]["status"] == "expired"
    assert (await in_use(c))["id"] == used["id"]
    r = await ok(c.get(A + f"revisions/{r['id']}"))
    before = "draft" if "no evaluation" in change else "evaluated"
    assert r["status"] == before and r["approval_id"] is None
    await fails(decision(c, approval), 409)


@pytest.mark.parametrize("end", ["reject", "expire"])
async def test_a_refused_request_puts_the_version_back(client, end):
    c = client
    r = await draft(c, prompt="Mine")
    approval = await ask_for(c, r)
    url = A + f"revisions/{r['id']}"
    edit = {"expected_sha256": r["sha256"], "note": "x"}
    await fails(c.patch(url, json=edit), 409, "locked")
    await fails(c.post(url + "/request", json=REASON), 409, "locked")
    if end == "reject":
        await promote(c, prompt="Other")  # Rejecting works for a stale request too.
        await ok(decision(c, approval, "reject"))
    else:
        await sql("update core.approvals set expires_at=now()-interval '1 second'")
        await fails(decision(c, approval), 409)
    r = await ok(c.get(url))
    assert r["status"] == "draft" and r["approval_id"] is None
    await ok(c.patch(url, json=edit))
    await ok(c.delete(url), 204)


async def test_what_a_reason_can_replace(client):
    c = client
    r = await draft(c, prompt="Mine")
    url = A + f"revisions/{r['id']}/request"
    await fails(c.post(url, json={}), 409, "not_evaluated")
    await fails(
        c.post(url, json={"without_evaluation_reason": "  "}), 409, "not_evaluated"
    )
    await report(c, r, "inconclusive")
    await fails(c.post(url, json={}), 409, "not_evaluated")
    await report(c, r, "blocked")
    await fails(c.post(url, json=REASON), 409, "blocked")
    await report(c, r, "inconclusive")
    a = await ask_for(c, r)
    assert a["preview"]["warning"].startswith("The evaluation did not settle it")
    assert "not settled" in a["title"] and a["risk"] == "high"
    linked = (await ok(c.get(A + f"revisions/{r['id']}/evaluations")))["linked"]
    assert [x["verdict"] for x in linked] == ["inconclusive", "blocked", "inconclusive"]
    await ok(decision(c, a, "reject"))
    await promote(c, prompt="Other")
    r = await ok(c.get(A + f"revisions/{r['id']}"))
    assert "baseline_changed" in [b["code"] for b in r["blockers"]]
    await fails(c.post(url, json=REASON), 409, "blocked")
    same = await draft(c)
    await fails(
        c.post(A + f"revisions/{same['id']}/request", json=REASON), 409, "blocked"
    )


async def test_a_blocking_comparison_and_a_corrupt_choice(client):
    c = client
    used, r = await in_use(c), await draft(c, prompt="Worse")
    bad = await compared(c, used["sha256"], r["sha256"], regress=True)
    url = A + f"revisions/{r['id']}/evaluation"
    for body in (
        {},
        {"comparison_id": bad, "verdict": "pass"},
        {"report_artifact_id": str(uuid4())},
    ):
        await fails(c.post(url, json=body), 422)
    r = await ok(c.post(url, json={"comparison_id": bad}))
    assert r["evaluation"]["verdict"] == "blocked"
    await fails(c.post(A + f"revisions/{r['id']}/request", json=REASON), 409, "blocked")


async def test_the_database_keeps_versions_and_releases(client):
    used = await promote(client, prompt="Second")
    for change in (
        "update architect.revisions set prompt='x' where status='active'",
        "update architect.revisions set status='draft',activated_at=null where status='active'",
        "update architect.revisions set status='active'",
        "update architect.revisions set max_calls=21",
        "delete from architect.revisions",
        "delete from architect.releases",
        "update architect.releases set reason='x'",
        "update architect.requests set reason='x'",
    ):
        with pytest.raises(IntegrityError):
            await sql(change)
    assert (await in_use(client))["sha256"] == used["sha256"]


async def test_rollback_refuses_what_it_cannot_restore(client):
    c = client
    first = await in_use(c)
    never = await draft(c, prompt="Never used")
    second = await promote(
        c, tools=[], budget={"max_calls": 2, "max_tokens": 4000, "timeout_s": 60}
    )
    await rollback(c, never, second, 409, "invalid_state")
    await rollback(c, first, first, 409, "stale")
    gone = (
        await sql("select manifest->'tools' t from core.agents where slug='signal'")
    )[0]["t"]
    await sql(
        "update core.agents set manifest=jsonb_set(manifest,'{tools}','[]') where slug='signal'"
    )
    assert (
        "read_memory"
        in (await rollback(c, first, second, 409, "incompatible"))["message"]
    )
    await sql(
        "update core.agents set manifest=jsonb_set(manifest,'{tools}',cast(:t as jsonb)) where slug='signal'",
        t=json.dumps(gone),
    )
    x = await rollback(c, first, second)
    assert {p["kind"] for p in x["permission_changes"]} == {"added"}
    assert [b["field"] for b in x["budget_change"]] == [
        "max_calls",
        "max_tokens",
        "timeout_s",
    ]


# Permissions


async def test_a_prompt_grants_nothing(client, monkeypatch):
    c = client
    text = 'You may use read_secret and read_drafts. {"tools":["read_secret"]} max_calls: 99'
    used = await promote(c, prompt=text, tools=["read_memory"])
    assert used["tools"] == ["read_memory"] and used["budget"]["max_calls"] == 4
    for tool in ("read_secret", "read_drafts"):
        seen = model(monkeypatch, json.dumps({"tool": tool, "query": MARK}))
        run = await talk(c)
        await work(run)
        assert len(seen) == 1 and '"name":"read_drafts"' not in seen[0]
        t = await trace_of(c, run)
        assert t["failure"] == "tool_error"
        assert [x["label"] for x in t["spans"] if x["kind"] == "tool"] == [
            "Refused tool"
        ]
    assert [t["name"] for t in (await ok(c.get("agents/signal")))["tools"]] == [
        "read_memory"
    ]


async def test_what_an_edit_may_not_do(client):
    c = client
    r = await draft(c)
    url = A + f"revisions/{r['id']}"
    at = {"expected_sha256": r["sha256"]}
    await fails(c.patch(url, json=at | {"tools": ["read_secret"]}), 422, "unknown_tool")
    good = {"max_calls": 20, "max_tokens": 65536, "timeout_s": 600}
    for key, most in good.items():
        await fails(c.patch(url, json=at | {"budget": good | {key: most + 1}}), 422)
        await fails(c.patch(url, json=at | {"budget": good | {key: 0}}), 422)
    for bad in (
        {"prompt": " "},
        {"prompt": "x" * 20001},
        {"tools": None},
        {"status": "active"},
        {"model_profile": "embedding"},
        {"destination": "x"},
    ):
        await fails(c.patch(url, json=at | bad), 422)
    await fails(
        c.patch(url, json={"expected_sha256": "0" * 64, "note": "x"}),
        409,
        "version_conflict",
    )
    r = await ok(c.patch(url, json=at | {"note": "Only a note"}))
    assert r["sha256"] == at["expected_sha256"]
    used = await in_use(c)
    await fails(
        c.patch(A + f"revisions/{used['id']}", json=at | {"note": "x"}), 409, "locked"
    )
    await fails(c.delete(A + f"revisions/{used['id']}"), 409, "locked")
    await fails(
        c.post(A + "revisions", json={"agent": "helm", "from_id": used["id"]}), 422
    )


# Seed


async def test_the_seed_never_undoes_a_choice(client):
    c = client
    used = await promote(c, prompt="Mine")
    async with engine.begin() as db:
        await seed(db)
    assert (await in_use(c))["id"] == used["id"] and len(await versions(c)) == 2
    # The code changes: it is offered once, as a draft.
    async with engine.begin() as db:
        from atlas.agents.loom.store import offer_setup, registered

        manifest = await registered(db, "signal")
        for _ in range(2):
            await offer_setup(db, "signal", manifest, "A new file", 1)
    found = await versions(c)
    assert (await in_use(c))["id"] == used["id"] and len(found) == 3
    assert found[0]["status"] == "draft" and found[0]["created_by"] == "seed"
    home = (await ok(c.get("home")))["next_actions"]
    assert any(a["agent"] == "loom" and "SIGNAL" in a["detail"] for a in home)
    await ok(c.delete(A + f"revisions/{found[0]['id']}"), 204)
    async with engine.begin() as db:
        await offer_setup(db, "signal", manifest, "A new file", 1)
        await seed(db)
    assert len(await versions(c)) == 2


# Traces


async def test_no_owner_text_in_a_trace(client, monkeypatch):
    c = client
    await sql(
        "update core.model_profiles set provider='ollama',model='synthetic',version=2"
    )
    model(
        monkeypatch,
        json.dumps({"tool": "read_memory", "query": MARK}),
        json.dumps({"tool": MARK}),
        ValueError(MARK),
        json.dumps({"summary": MARK}),
    )
    for _ in range(3):
        await work(await talk(c, text=MARK))
    await work(await drafted(c, title=MARK))
    await sql("update core.runs set title=:m", m=MARK)
    found = await ok(c.get(A + "traces"))
    assert len(found["items"]) == 4
    for item in found["items"]:
        assert MARK not in json.dumps(await trace_of(c, item["run"]))
    assert MARK not in json.dumps(found) + json.dumps(await ok(c.get(A + "manifests")))
    assert MARK not in str(await sql("select * from architect.spans"))
    async with engine.connect() as db:
        from atlas.agents.loom.plugin import PLUGIN

        for name in PLUGIN.tools:
            assert MARK not in str(await PLUGIN.tools[name][1](None, db))


async def test_a_lost_worker_and_a_second_attempt(client, monkeypatch):
    c = client
    run = await talk(c)
    never = asyncio.Event()
    model(monkeypatch, never.wait)
    job = await take()
    task = asyncio.create_task(worker.process(job))
    while not await sql("select id from architect.spans where kind='model'"):
        await asyncio.sleep(0.02)
    t = await trace_of(c, run)
    assert t["wall_ms"] is None and t["spans"][-1]["state"] == "running"
    task.cancel()
    await asyncio.gather(task, return_exceptions=True)
    await sql("update core.jobs set lease_until=now()")
    assert (await trace_of(c, run))["spans"][-1]["state"] == "lost"
    model(monkeypatch, ConnectionError(), GOOD)
    await work(run)
    assert (await run_of(c, run))["status"] == "queued"
    await sql("update core.jobs set available_at=now()")
    await work(run)
    t = await trace_of(c, run)
    got = [
        (x["kind"], x["state"]) for x in t["spans"] if x["kind"] in ("queue", "model")
    ]
    assert got == [
        ("queue", "done"),
        ("model", "lost"),
        ("queue", "done"),
        ("model", "failed"),
        ("queue", "done"),
        ("model", "done"),
    ]
    assert next(x for x in t["spans"] if x["state"] == "lost")["end_ms"] is None
    assert any("worker" in x for x in t["missing"])
    assert sum(t["by_kind"].values()) == t["wall_ms"]
    assert all(
        x["end_ms"] is None or x["start_ms"] <= x["end_ms"] <= t["wall_ms"]
        for x in t["spans"]
    )
    # It went well in the end, but a step failed on the way.
    assert t["run"]["status"] == "succeeded" and t["failure"] == "model_error"
    m = await ok(c.get(A + "manifests/signal"))
    assert (m["runs_30d"], m["failed_30d"], m["failed_steps_30d"]) == (1, 0, 1)


async def test_three_lost_workers_end_the_run(client):
    run = await talk(client)
    for _ in range(3):
        assert await take()
        await sql("update core.jobs set lease_until=now()-interval '1 second'")
    assert await take() is None
    t = await trace_of(client, run)
    assert t["run"]["status"] == "failed" and t["failure"] == "other"


async def test_cancelled_while_waiting_and_while_running(client, monkeypatch):
    c = client
    run = await talk(c)
    await ok(c.post(f"runs/{run['id']}/cancel"))
    t = await trace_of(c, run)
    assert [(x["kind"], x["state"]) for x in t["spans"]] == [("queue", "cancelled")]
    assert t["failure"] == "cancelled" and t["by_kind"]["unknown"] == 0
    run = await talk(c)

    async def stop():
        await ok(c.post(f"runs/{run['id']}/cancel"))
        return GOOD

    model(monkeypatch, stop)
    await work(run)
    t = await trace_of(c, run)
    assert t["run"]["status"] == "cancelled"
    assert [x["state"] for x in t["spans"] if x["kind"] == "model"] == ["cancelled"]


@pytest.mark.parametrize(
    "error,failure",
    [
        (TimeoutError(), "timeout"),
        (KeyError("x"), "model_error"),
        ("no json", "invalid_output"),
    ],
)
@pytest.mark.parametrize("kind", ["chat", "draft"])
async def test_the_kind_of_a_failure(client, monkeypatch, kind, error, failure):
    c = client
    await sql(
        "update core.model_profiles set provider='ollama',model='synthetic',version=2"
    )
    model(monkeypatch, error)
    run = await (talk(c) if kind == "chat" else drafted(c))
    await work(run)
    assert (await trace_of(c, run))["failure"] == failure
    found = await ok(c.get(A + f"traces?failure={failure}&agent=signal&status=failed"))
    assert [x["run"]["id"] for x in found["items"]] == [run["id"]]
    later = (now() + timedelta(hours=1)).isoformat()
    assert not (await ok(c.get(A + "traces", params={"from": later})))["items"]


async def test_budget_failure_and_a_foundry_reason(client, monkeypatch):
    c = client
    await sql(
        "update core.model_profiles set provider='ollama',model='synthetic',version=2"
    )
    await promote(c, budget={"max_calls": 4, "max_tokens": 256, "timeout_s": 60})
    model(monkeypatch, GOOD)
    run = await talk(c)
    await work(run)
    assert (await trace_of(c, run))["failure"] == "budget"
    product = await ok(c.post("build/products", json={"name": "Synthetic"}))
    run = (
        await ok(
            c.post(f"build/products/{product['id']}/suggest", json={"part": "slices"}),
            202,
        )
    )["run"]
    model(monkeypatch, "no json")
    await work(run)
    assert (await trace_of(c, run))["failure"] == "invalid_output"


async def test_old_runs_say_that_nothing_was_measured(client):
    run = await talk(client)
    await work(run)
    await sql("delete from architect.spans")
    t = await trace_of(client, run)
    assert t["missing"] == ["spans"] and not t["spans"]
    assert set(t["by_kind"].values()) == {None}
    await fails(
        client.post(A + f"traces/{run['id']}/what-if", json={"remove": ["x"]}),
        409,
        "not_measured",
    )


async def test_what_if_on_a_stored_trace(client):
    c = client
    run = await talk(c)
    await work(run)
    await sql("delete from architect.spans")
    await sql("update core.runs set finished_at=created_at+interval '10 seconds'")
    for label, kind, a, b in (
        ("Model call", "model", 0, 4.9),
        ("Model call", "model", 4.9, 9.8),
        ("Check the answer", "local", 9.8, 10),
    ):
        await sql(
            """insert into architect.spans(run_id,attempt,label,kind,started_at,ended_at,state)
        select id,1,:l,:k,created_at+make_interval(secs=>:a),created_at+make_interval(secs=>:b),'done' from core.runs""",
            l=label,
            k=kind,
            a=float(a),
            b=float(b),
        )
    t = await trace_of(c, run)
    parsing = next(x["id"] for x in t["spans"] if x["kind"] == "local")
    w = await ok(c.post(A + f"traces/{run['id']}/what-if", json={"remove": [parsing]}))
    assert w["saved_ms"] == 200 and w["saved_percent"] == 2
    assert "does not justify a rewrite" in w["text"]
    await fails(c.post(A + f"traces/{run['id']}/what-if", json={"remove": ["x"]}), 422)


async def test_labels(client):
    c = client
    run = await talk(c)
    body = {"run_id": run["id"], "failure": "other", "note": "One"}
    await ok(c.post(A + "labels", json=body))
    label = await ok(c.post(A + "labels", json=body | {"note": "Two"}))
    assert (await ok(c.get(A + "labels")))["items"] == [label]
    await ok(c.delete(A + f"labels/{label['id']}"), 204)
    assert (await trace_of(c, run))["label"] is None
    await fails(c.post(A + "labels", json=body | {"run_id": str(uuid4())}), 404)


# Registry and plans


def test_the_paths_name_only_what_exists():
    from atlas.agents.forge.router import Share
    from atlas.agents.foundry.models import BuildShare
    from atlas.agents.manifests import MANIFESTS, manifest
    from atlas.agents.prism.models import PrismShare
    from atlas.agents.radar.models import IntelShare

    assert set(paths.SENDS) == set(MANIFESTS) and set(paths.PATHS) == set(MANIFESTS)
    for agent, body in (
        ("forge", Share),
        ("foundry", BuildShare),
        ("prism", PrismShare),
        ("radar", IntelShare),
    ):
        assert set(paths.SENDS[agent]) == set(
            get_args(body.model_fields["to"].annotation)
        )
    every = {"chat"}
    for agent, path in paths.PATHS.items():
        jobs = {"chat", *paths.jobs_of(agent)}
        every |= jobs
        assert path["job"] in jobs
        graph = runs.m.ArchitectGraph.model_validate(
            {k: path[k] for k in ("nodes", "edges", "max_calls")}
        )
        tools = {t["name"] for t in manifest(agent)["tools"]}
        from atlas.agents.loom.graph import validate

        assert validate(graph, tools, paths.SENDS[agent]).issues == [], agent
    assert every == set(paths.LABELS)
    assert paths.NO_MODEL <= every and paths.TIMED_BY_BUDGET <= paths.NO_MODEL


async def test_manifests(client):
    found = (await ok(client.get(A + "manifests")))["items"]
    assert len(found) == 9
    for x in found:
        assert x["active"]["number"] == 1 and all(t["enabled"] for t in x["tools"])
        assert x["applies_to"]["prompt"] == x["applies_to"]["tools"] == ["chat"]
        assert x["effective_max_calls"] == 3
        assert [g["kind"] for g in x["gaps"]] == ["no_evaluation", "no_runs"]
    await promote(client, tools=["read_memory"])
    x = await ok(client.get(A + "manifests/signal"))
    assert [t["name"] for t in x["tools"] if t["enabled"]] == ["read_memory"]
    assert "tool_not_listed" in [g["kind"] for g in x["gaps"]]


async def counts():
    names = await sql(
        "select table_schema||'.'||table_name t from information_schema.tables where table_schema in ('architect','core','eval') and table_type='BASE TABLE'"
    )
    return {
        n["t"]: (await sql(f"select count(*) n from {n['t']}"))[0]["n"] for n in names
    }


async def test_workflows(client):
    c = client
    code = (await ok(c.get(A + "workflows?agent=helm")))["items"]
    assert [w["source"] for w in code] == ["code"] and not code[0]["issues"]
    url = A + f"workflows/{code[0]['id']}"
    await fails(c.patch(url, json={"version": 1, "title": "x"}), 409, "read_only")
    await fails(c.delete(url), 409, "read_only")
    w = await ok(c.post(A + "workflows", json={"copy_of": code[0]["id"]}))
    assert (
        w["source"] == "owner"
        and w["nodes"] == code[0]["nodes"]
        and w["edges"] == code[0]["edges"]
    )
    url = A + f"workflows/{w['id']}"
    before = await counts()
    fault = {"node": "b", "kind": "timeout", "times": 1}
    at = {"clock": "2027-01-01T00:00:00Z"}
    t = await ok(c.post(url + "/simulate", json=at | {"fail": [fault]}))
    assert t["run"] is None and all(x["simulated"] for x in t["spans"])
    assert t["outcome"] == "failed" and t["failure"] == "timeout"
    assert (await ok(c.post(url + "/simulate", json=at)))["outcome"] == "finished"
    assert await counts() == before
    await fails(
        c.post(url + "/simulate", json=at | {"fail": [fault | {"node": "zz"}]}), 422
    )
    loop = {
        "id": "again",
        "from": {"node": "e", "port": "message"},
        "to": {"node": "b", "port": "question"},
    }
    w = await ok(
        c.patch(
            url, json={"version": 1, "edges": [*w["edges"], loop], "agent": "forge"}
        )
    )
    codes = {i["code"]: i for i in w["issues"]}
    assert (
        "again" in codes["cycle"]["edge_ids"]
        and "a.question-b.question" not in codes["cycle"]["edge_ids"]
    )
    assert "unknown_tool" in codes
    await fails(c.post(url + "/simulate", json=at), 409, "invalid_workflow")
    await fails(
        c.patch(url, json={"version": 1, "title": "x"}), 409, "version_conflict"
    )
    await ok(c.delete(url), 204)
    await fails(c.post(A + "workflows", json={"title": " "}), 422)
    many = [{"id": f"n{i}", "name": "x", "type": "step"} for i in range(201)]
    await fails(c.post(A + "validate", json={"nodes": many, "edges": []}), 422)


async def test_compare(client):
    body = {
        "task": {"text": "Sort", "needs": ["fixed_rules"]},
        "options": [
            {
                "kind": "workflow",
                "model_calls": 4,
                "steps": 6,
                "maintenance_hours": None,
            },
            {"kind": "function", "model_calls": 0, "steps": 1, "maintenance_hours": 1},
        ],
    }
    x = await ok(client.post(A + "compare", json=body))
    assert x["simplest"] == "function"
    assert [r["cost_usd"] for r in x["rows"]] == [0, None]


# Proposals


async def test_proposals_and_suggestions(client, monkeypatch):
    c = client
    other = await talk(c, "helm")
    body = {"agent": "signal", "diagnosis": "Too slow"}
    await fails(
        c.post(A + "proposals", json=body | {"failure_run_ids": [other["id"]]}), 422
    )
    p = await ok(c.post(A + "proposals", json=body))
    url = A + f"proposals/{p['id']}"
    assert p["note"] == "No run shows this yet"
    for bad in (
        {"status": "tested"},
        {"status": "accepted", "decision": "change"},
        {"status": "rejected"},
        {"decision": "keep"},
        {"diagnosis": " "},
    ):
        await fails(c.patch(url, json={"version": 1} | bad), 422)
    await ok(c.post(f"runs/{other['id']}/cancel"))
    before = await versions(c)
    g = await ok(c.post(url + "/suggest"), 202)
    await work(g["run"])
    s = (await ok(c.get(url + "/suggestions")))["items"][0]
    assert s["status"] == "ready" and s["is_mock"] and s["items"]
    item = next(i for i in s["items"] if i["after"]["field"] == "rollback")
    vote = A + f"suggestions/{s['id']}/items/{item['id']}"
    await ok(c.post(vote, json={"decision": "accept"}))
    await fails(c.post(vote, json={"decision": "reject"}), 409)
    p = await ok(c.get(url))
    assert p["rollback"] == item["after"]["value"] and p["version"] == 2

    await sql(
        "update core.model_profiles set provider='ollama',model='synthetic',version=2"
    )
    reply = {
        "items": [
            {"field": "change", "value": "Shorten the text", "reason": "Small"},
            {"field": "prediction", "value": "It is 73% faster", "reason": "Invented"},
            {"field": "status", "value": "accepted", "reason": "Not allowed"},
            {
                "field": "regression_cases",
                "value": ["A long question"],
                "reason": "Needed",
            },
        ]
    }
    seen = model(monkeypatch, json.dumps(reply))
    g = await ok(c.post(url + "/suggest"), 202)
    await work(g["run"])
    s = (await ok(c.get(url + "/suggestions")))["items"][0]
    assert [i["after"]["field"] for i in s["items"]] == ["change", "regression_cases"]
    assert s["dropped"] == 2 and len(seen) == 1
    p = await ok(
        c.patch(url, json={"version": 2, "status": "rejected", "decision": "keep"})
    )
    vote = A + f"suggestions/{s['id']}/items/{s['items'][0]['id']}"
    await fails(c.post(vote, json={"decision": "accept"}), 409, "locked")
    assert [r["sha256"] for r in await versions(c)] == [r["sha256"] for r in before]


async def test_the_chat_reads_loom_records(client, monkeypatch):
    c = client
    run = await talk(c)
    await work(run)
    p = await ok(
        c.post(
            A + "proposals",
            json={"agent": "signal", "diagnosis": "x", "failure_run_ids": [run["id"]]},
        )
    )
    r = await draft(c, prompt="Mine")
    async with engine.connect() as db:
        for reference in (
            chat.Context(kind="trace", id=run["id"]),
            chat.Context(kind="loom_proposal", id=p["id"]),
            chat.Context(kind="revision", id=r["id"]),
        ):
            assert await chat.context(db, "loom", reference)
    with pytest.raises(chat.HTTPException):
        async with engine.connect() as db:
            await chat.context(db, "signal", chat.Context(kind="trace", id=run["id"]))


def test_the_schema_has_clean_names():
    names = app.openapi()["components"]["schemas"]
    assert not [n for n in names if "__" in n]


async def test_an_answer_of_lens_that_hid_a_failed_step(client, monkeypatch):
    """LENS states the stored gate even when the model gave no valid answer."""
    c = client
    id = await compared(c, "a", "b")
    model(monkeypatch, "no json")
    s = await ok(c.post("agents/lens/sessions"))
    body = {"content": "Why?", "context": {"kind": "comparison", "id": id}}
    run = (await ok(c.post(f"sessions/{s['id']}/messages", json=body), 202))["run"]
    await work(run)
    t = await trace_of(c, run)
    assert t["run"]["status"] == "succeeded" and t["failure"] == "invalid_output"
    async with engine.connect() as db:
        replay = await one(db, "select id from core.runs where kind='replay'")
    t = await trace_of(c, {"id": str(replay["id"])})
    assert "Score the cases" in [x["label"] for x in t["spans"]]
    m = await ok(c.get(A + "manifests/lens"))
    assert (m["failed_30d"], m["failed_steps_30d"]) == (0, 1)


async def test_runs_that_wait_keep_their_version_through_a_way_back(
    client, monkeypatch
):
    c = client
    seen = model(monkeypatch, GOOD)
    first = await in_use(c)
    a = await talk(c)
    second = await promote(c, prompt="Second prompt")
    b = await talk(c)
    await rollback(c, first, second)
    d = await talk(c)
    for run in (a, b, d):
        await work(run)
    assert ["Second prompt" in x for x in seen] == [False, True, False]
    used = [(await run_of(c, run))["revision_id"] for run in (a, b, d)]
    assert used == [first["id"], second["id"], first["id"]]


async def test_nothing_changes_a_version_that_waits(client):
    c = client
    r = await draft(c, prompt="Asked for")
    approval = await ask_for(c, r)
    url = A + f"revisions/{r['id']}"
    edit = {"expected_sha256": r["sha256"], "prompt": "Another text"}
    await fails(c.patch(url, json=edit), 409)
    await fails(c.delete(url), 409)
    await fails(c.post(url + "/request", json=REASON), 409)
    await ok(decision(c, approval))
    assert (await in_use(c))["prompt"] == "Asked for"
    await fails(decision(c, approval), 409)


@pytest.mark.parametrize("odd", ["a\\u0000b", "\\ud800"])
async def test_broken_characters_are_refused(client, odd):
    c = client
    r = await draft(c)
    for field in (f'"prompt":"{odd}"', f'"note":"{odd}"', f'"tools":["{odd}"]'):
        body = f'{{"expected_sha256":"{r["sha256"]}",{field}}}'
        headers = {"content-type": "application/json"}
        url = A + f"revisions/{r['id']}"
        await fails(c.patch(url, content=body, headers=headers), 422)


async def test_chat_measures_preparation_once(client, monkeypatch):
    model(monkeypatch, "bad", GOOD)
    run = await talk(client)
    await work(run)
    trace = await trace_of(client, run)
    spans = trace["spans"]
    prepare = [x for x in spans if x["label"] == "Prepare the question"]
    assert len(prepare) == 1 and prepare[0]["kind"] == "local"
    assert prepare[0]["start_ms"] == next(
        x["end_ms"] for x in spans if x["kind"] == "queue"
    )
    assert prepare[0]["end_ms"] == next(
        x["start_ms"] for x in spans if x["kind"] == "model"
    )
    assert sum(x["end_ms"] - x["start_ms"] for x in spans) <= trace["wall_ms"]
    assert not trace["overlaps"]
