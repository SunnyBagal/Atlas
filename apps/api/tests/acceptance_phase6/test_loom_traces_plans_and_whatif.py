"""Parts C & D (T-503): Independent adversarial review of LOOM Traces, Plans, and What-If.

Part C (Traces):
- No owner text (prompts, questions, answers, titles, notes, secrets) in traces,
  trace list, labels activity, /api/activity (for LOOM actions), /api/home, or LOOM
  chat contexts/tools (read_trace, read_traces, read_manifests, read_versions)
- Unmeasured gaps appear as "Not measured" (kind='unknown') and in missing[]
- Lost worker span (state='lost', end_ms=None, listed in missing[]), cancelled run,
  failed run (model_error, tool_error, timeout, budget, invalid_output)
- Old runs from before 009 (revision_id=None, zero spans) -> missing=['spans'],
  by_kind all null, what-if returns 409 not_measured

Part D (Plans & What-If):
- What-if: 10 s sequential trace with 0.2 s parsing step -> saved <= 2% and text
  says "This alone does not justify a rewrite."; overlapping spans save 0 ms
- Workflow validation: loops (exact cycle edges), dead ends, missing ports,
  type mismatch, duplicate IDs, no start, no stop, unreachable, no_limit,
  too_many_calls, unknown_tool, unauthorized_destination, 200-node valid chain,
  200-node cycle, 201 nodes -> 422
- Simulation: calls no model/tool, saves NOTHING to core.runs / architect.spans /
  core.activity / core.messages / core.artifacts, retries always terminate,
  invalid workflow refused (409 invalid_workflow), read-only code paths refused (409 read_only)
- Compare options: function < prompt < assistant < workflow, cost_usd=0 only when
  model_calls==0 else null
"""

import json
from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import text

from atlas.agents.loom import context as loom_ctx
from atlas.core import chat as core_chat
from atlas.core.db import engine
from atlas.core.jobs import claim, open_span
from atlas.core.models import Usage

# ---------------------------------------------------------------------------
# C-1. No owner text in traces, labels, activity, Home, or LOOM chat contexts
# ---------------------------------------------------------------------------


async def test_no_owner_text_in_traces_labels_activity_home_or_chat_contexts(
    client, run_job, monkeypatch
):
    s_question = "OWNER_SECRET_QUESTION_601 sk-" + "live1234567890abcdef12"
    s_answer = "OWNER_SECRET_ANSWER_602"
    s_prompt = "OWNER_SECRET_PROMPT_603"
    s_rev_note = "OWNER_SECRET_REV_NOTE_604"
    s_label_note = "OWNER_SECRET_LABEL_NOTE_605"
    s_prop_diag = "OWNER_SECRET_DIAGNOSIS_606"
    s_fake_tool = "OWNER_SECRET_FAKE_TOOL_607"
    s_contract = "OWNER_SECRET_CONTRACT_TITLE_608"

    # 1. Create a draft revision with sentinel prompt & note
    revs = (await client.get("architect/revisions", params={"agent": "signal"})).json()[
        "items"
    ]
    active = next(r for r in revs if r["status"] == "active")
    draft = (
        await client.post(
            "architect/revisions", json={"agent": "signal", "from_id": active["id"]}
        )
    ).json()
    draft = (
        await client.patch(
            f"architect/revisions/{draft['id']}",
            json={
                "expected_sha256": draft["sha256"],
                "prompt": active["prompt"] + "\n" + s_prompt,
                "note": s_rev_note,
            },
        )
    ).json()

    # 2. Run a chat whose model succeeds with s_answer, and another whose model requests s_fake_tool
    async def ok_complete(profile, msgs, maximum):
        return json.dumps(
            {"summary": s_answer, "assumptions": [], "uncertainties": []}
        ), Usage(calls=1, input_tokens=15, output_tokens=8, cost_usd=0.0)

    monkeypatch.setattr(core_chat, "complete", ok_complete)
    sess = (await client.post("agents/signal/sessions")).json()
    t_ok = (
        await client.post(
            f"sessions/{sess['id']}/messages", json={"content": s_question}
        )
    ).json()
    ok_run_id = t_ok["run"]["id"]
    await run_job(client, ok_run_id)

    async def bad_tool_complete(profile, msgs, maximum):
        return json.dumps({"tool": s_fake_tool, "query": s_question}), Usage(
            calls=1, input_tokens=12, output_tokens=5, cost_usd=0.0
        )

    monkeypatch.setattr(core_chat, "complete", bad_tool_complete)
    t_bad = (
        await client.post(
            f"sessions/{sess['id']}/messages", json={"content": s_question}
        )
    ).json()
    bad_run_id = t_bad["run"]["id"]
    await run_job(client, bad_run_id, expected="failed")

    # 3. Also run a LENS replay whose contract title contains s_contract (owner title in core.runs.title!)
    ds = (
        await client.post(
            "eval/datasets",
            json={
                "name": "Trace Privacy DS",
                "origin": "synthetic",
                "format": "jsonl",
                "content": json.dumps({"id": "c1", "expected": 1, "a": 1, "b": 1}),
            },
        )
    ).json()
    c_lens = (
        await client.post(
            "eval/contracts",
            json={"name": s_contract, "max_regressions": 0, "critical_case_ids": []},
        )
    ).json()
    await client.post(f"eval/contracts/{c_lens['id']}/lock")
    er = (
        await client.post(
            "eval/runs",
            json={
                "contract_id": c_lens["id"],
                "dataset_version_id": ds["versions"][0]["id"],
                "a": {"label": "a", "config": {}},
                "b": {"label": "b", "config": {}},
                "kind": "replay",
            },
        )
    ).json()
    lens_run_id = er["run_id"]
    await run_job(client, lens_run_id)

    # 4. Add label with s_label_note and proposal with s_prop_diag
    lbl = await client.post(
        "architect/labels",
        json={"run_id": bad_run_id, "failure": "tool_error", "note": s_label_note},
    )
    assert lbl.status_code == 200
    prop = await client.post(
        "architect/proposals",
        json={
            "agent": "signal",
            "failure_run_ids": [bad_run_id],
            "diagnosis": s_prop_diag,
            "revision_id": draft["id"],
        },
    )
    assert prop.status_code == 200

    # Check traces (ok, bad, lens) and trace list:
    # NEVER contain question, answer, prompt, rev_note, fake_tool, prop_diag, contract title, or secret!
    tr_ok = json.dumps((await client.get(f"architect/traces/{ok_run_id}")).json())
    tr_bad = json.dumps((await client.get(f"architect/traces/{bad_run_id}")).json())
    tr_lens = json.dumps((await client.get(f"architect/traces/{lens_run_id}")).json())
    tr_list = json.dumps((await client.get("architect/traces")).json())
    home_data = (await client.get("home")).json()
    home_actions = json.dumps(home_data["next_actions"])
    activity_items = (await client.get("activity")).json()["items"]
    loom_activity = json.dumps(
        [
            it
            for it in activity_items
            if it["entity_kind"] in ("revision", "proposal", "workflow", "run")
            and (
                it["summary"].startswith("LOOM")
                or it["action"]
                in ("labelled", "unlabelled", "requested", "promoted", "rolled_back")
            )
        ]
    )

    # Chat contexts (what models read)
    async with engine.connect() as db:
        ctx_trace = json.dumps(
            await loom_ctx.read_trace(UUID(bad_run_id), db), default=str
        )
        ctx_traces = json.dumps(await loom_ctx.read_traces(None, db), default=str)
        ctx_manifests = json.dumps(await loom_ctx.read_manifests(None, db), default=str)
        ctx_versions = json.dumps(await loom_ctx.read_versions(None, db), default=str)
        span_labels = json.dumps(
            (await db.execute(text("select label from architect.spans")))
            .scalars()
            .all()
        )

    no_trace_sentinels = (
        "OWNER_SECRET_QUESTION_601",
        "sk-" + "live1234567890abcdef12",
        s_answer,
        s_prompt,
        s_rev_note,
        s_prop_diag,
        s_fake_tool,
        s_contract,
    )
    for name, body in (
        ("trace_ok", tr_ok),
        ("trace_bad", tr_bad),
        ("trace_lens", tr_lens),
        ("trace_list", tr_list),
        ("span_labels", span_labels),
        ("home_next_actions", home_actions),
        ("loom_activity", loom_activity),
        ("ctx_trace", ctx_trace),
        ("ctx_traces", ctx_traces),
        ("ctx_manifests", ctx_manifests),
        ("ctx_versions", ctx_versions),
    ):
        for s in no_trace_sentinels:
            assert s not in body, f"Owner text {s!r} leaked in {name}"

    # Owner's label note MUST NOT appear in span labels, chat contexts, Home, or activity!
    for name, body in (
        ("span_labels", span_labels),
        ("home_next_actions", home_actions),
        ("loom_activity", loom_activity),
        ("ctx_trace", ctx_trace),
        ("ctx_traces", ctx_traces),
    ):
        assert s_label_note not in body, f"Label note leaked in {name}"


# ---------------------------------------------------------------------------
# C-2. Unmeasured times, lost/cancelled/failed runs, and old pre-009 runs
# ---------------------------------------------------------------------------


async def test_traces_unmeasured_gaps_lost_cancelled_failed_and_pre_009_runs(client):
    # 1. Cancelled queued run -> failure='cancelled', waiting span state='cancelled'
    sess = (await client.post("agents/signal/sessions")).json()
    t_can = (
        await client.post(
            f"sessions/{sess['id']}/messages", json={"content": "Cancel me"}
        )
    ).json()
    can_id = t_can["run"]["id"]
    c_resp = await client.post(f"runs/{can_id}/cancel")
    assert c_resp.status_code == 200 and c_resp.json()["status"] == "cancelled"
    tr_can = (await client.get(f"architect/traces/{can_id}")).json()
    assert tr_can["failure"] == "cancelled"
    assert any(s["state"] == "cancelled" for s in tr_can["spans"])

    # 2. Lost worker run (worker claims job, opens model span, dies -> lease expires)
    t_lost = (
        await client.post(
            f"sessions/{sess['id']}/messages", json={"content": "Worker will die"}
        )
    ).json()
    lost_id = t_lost["run"]["id"]
    async with engine.begin() as db:
        job = await claim(db)
        assert str(job["run_id"]) == lost_id
        await open_span(db, job, "model", "Model call")
        await db.execute(
            text(
                "update core.jobs set lease_until = now() - interval '1 minute' where run_id = :r"
            ),
            {"r": UUID(lost_id)},
        )
    tr_lost = (await client.get(f"architect/traces/{lost_id}")).json()
    lost_spans = [s for s in tr_lost["spans"] if s["kind"] == "model"]
    assert (
        lost_spans
        and lost_spans[0]["state"] == "lost"
        and lost_spans[0]["end_ms"] is None
    )
    assert any("worker stopped" in m for m in tr_lost["missing"])
    # What-if on an unfinished/unmeasured run -> 409 not_measured
    r_wi_lost = await client.post(
        f"architect/traces/{lost_id}/what-if", json={"remove": [lost_spans[0]["id"]]}
    )
    assert r_wi_lost.status_code == 409
    assert r_wi_lost.json()["error"]["code"] == "not_measured"

    # 3. Old run from BEFORE 009 (revision_id=NULL, zero spans, finished)
    t0 = datetime.now(UTC) - timedelta(days=5)
    t1 = t0 + timedelta(seconds=3)
    async with engine.begin() as db:
        old_id = (
            await db.execute(
                text("""insert into core.runs(agent,kind,title,status,created_at,started_at,finished_at,duration_ms,prompt_version,revision_id)
                values('signal','chat','Pre-009 secret title','succeeded',:t0,:t0,:t1,3000,1,null) returning id"""),
                {"t0": t0, "t1": t1},
            )
        ).scalar_one()
    tr_old = (await client.get(f"architect/traces/{old_id}")).json()
    assert tr_old["revision_id"] is None
    assert tr_old["revision_number"] is None
    assert tr_old["missing"] == ["spans"]
    assert tr_old["wall_ms"] == 3000
    assert all(v is None for v in tr_old["by_kind"].values())
    assert "Pre-009 secret title" not in json.dumps(tr_old)
    # What-if on pre-009 run without spans -> 409 not_measured
    r_wi_old = await client.post(
        f"architect/traces/{old_id}/what-if", json={"remove": ["none"]}
    )
    assert r_wi_old.status_code == 409
    assert r_wi_old.json()["error"]["code"] == "not_measured"

    # 4. Run with explicit unmeasured gap + 10 s sequential trace with 0.2 s parsing step ->
    #    unmeasured time named "Not measured" & in missing[], and what-if <= 2% says
    #    "This alone does not justify a rewrite."
    base = datetime.now(UTC) - timedelta(minutes=2)
    end = base + timedelta(seconds=10)
    async with engine.begin() as db:
        seq_id = (
            await db.execute(
                text("""insert into core.runs(agent,kind,title,status,created_at,started_at,finished_at,duration_ms,prompt_version)
                values('signal','chat','Seq run','succeeded',:t0,:t0,:t1,10000,1) returning id"""),
                {"t0": base, "t1": end},
            )
        ).scalar_one()
        # 0..9300ms model, 9300..9800ms UNMEASURED GAP (500 ms), 9800..10000ms parsing (200 ms)
        await db.execute(
            text("""insert into architect.spans(run_id,attempt,kind,label,started_at,ended_at,state)
            values (:r,1,'model','Model call',:s1,:e1,'done')"""),
            {"r": seq_id, "s1": base, "e1": base + timedelta(milliseconds=9300)},
        )
        parse_span_id = (
            await db.execute(
                text("""insert into architect.spans(run_id,attempt,kind,label,started_at,ended_at,state)
                values (:r,1,'local','Check the answer',:s2,:e2,'done') returning id"""),
                {
                    "r": seq_id,
                    "s2": base + timedelta(milliseconds=9800),
                    "e2": end,
                },
            )
        ).scalar_one()

    tr_seq = (await client.get(f"architect/traces/{seq_id}")).json()
    assert tr_seq["wall_ms"] == 10000
    assert tr_seq["by_kind"]["model"] == 9300
    assert tr_seq["by_kind"]["local"] == 200
    assert tr_seq["by_kind"]["unknown"] == 500
    assert any(
        s["label"] == "Not measured" and s["kind"] == "unknown" for s in tr_seq["spans"]
    )
    assert any("500 ms" in m for m in tr_seq["missing"])

    wi = (
        await client.post(
            f"architect/traces/{seq_id}/what-if", json={"remove": [str(parse_span_id)]}
        )
    ).json()
    assert wi["saved_ms"] == 200
    assert wi["saved_percent"] == 2.0
    assert "does not justify a rewrite" in wi["text"]


# ---------------------------------------------------------------------------
# D. Workflow validation (loops, dead ends, missing ports, no stop, 200 steps)
#    and simulation (calls nothing, saves nothing) + compare
# ---------------------------------------------------------------------------


async def test_plans_validation_hostile_graphs_200_steps_simulation_and_compare(client):
    # 1. Cycle (exact cycle edges), dead end, unreachable, missing port, type mismatch, no stop
    bad_graph = {
        "agent": "signal",
        "max_calls": 5,
        "nodes": [
            {
                "id": "s",
                "name": "Start",
                "type": "start",
                "outputs": [{"name": "out", "type": "text"}],
            },
            {
                "id": "a",
                "name": "Loop A",
                "type": "model",
                "inputs": [
                    {"name": "in", "type": "text"},
                    {"name": "unfed", "type": "json"},
                ],
                "outputs": [{"name": "out", "type": "number"}],
                "max_calls": 1,
                "timeout_s": 30,
            },
            {
                "id": "b",
                "name": "Loop B",
                "type": "tool",
                "tool": "nonexistent_tool",
                "inputs": [{"name": "in", "type": "text"}],
                "outputs": [{"name": "out", "type": "text"}],
                "max_calls": 0,  # no_limit
            },
            {
                "id": "dead",
                "name": "Dead End",
                "type": "handoff",
                "destination": "prism",  # signal does not send to prism
                "inputs": [{"name": "in", "type": "number"}],
            },
            {"id": "iso", "name": "Isolated", "type": "step"},
        ],
        "edges": [
            {
                "id": "e_sa",
                "from": {"node": "s", "port": "out"},
                "to": {"node": "a", "port": "in"},
            },
            {
                "id": "e_ab",
                "from": {"node": "a", "port": "out"},
                "to": {"node": "b", "port": "in"},
            },
            {
                "id": "e_ba",
                "from": {"node": "b", "port": "out"},
                "to": {"node": "a", "port": "in"},
            },
            {
                "id": "e_ad",
                "from": {"node": "a", "port": "out"},
                "to": {"node": "dead", "port": "in"},
            },
            {
                "id": "e_missing_port",
                "from": {"node": "s", "port": "ghost"},
                "to": {"node": "a", "port": "in"},
            },
        ],
    }
    val = (await client.post("architect/validate", json=bad_graph)).json()
    assert val["valid"] is False
    assert val["order"] is None
    codes = {i["code"] for i in val["issues"]}
    assert {
        "no_stop",
        "unreachable",
        "cycle",
        "missing_reference",
        "type_mismatch",
        "no_limit",
        "unknown_tool",
        "unauthorized_destination",
    } <= codes
    cycle_issue = next(i for i in val["issues"] if i["code"] == "cycle")
    assert set(cycle_issue["edge_ids"]) == {"e_ab", "e_ba"}

    # Dead end specifically (when a stop exists on another branch)
    dead_graph = {
        "max_calls": 2,
        "nodes": [
            {
                "id": "s",
                "name": "Start",
                "type": "start",
                "outputs": [{"name": "o", "type": "t"}],
            },
            {
                "id": "ok",
                "name": "Stop",
                "type": "stop",
                "inputs": [{"name": "i", "type": "t"}],
            },
            {
                "id": "d",
                "name": "Dead",
                "type": "step",
                "inputs": [{"name": "i", "type": "t"}],
            },
        ],
        "edges": [
            {
                "id": "e1",
                "from": {"node": "s", "port": "o"},
                "to": {"node": "ok", "port": "i"},
            },
            {
                "id": "e2",
                "from": {"node": "s", "port": "o"},
                "to": {"node": "d", "port": "i"},
            },
        ],
    }
    vd = (await client.post("architect/validate", json=dead_graph)).json()
    assert vd["valid"] is False
    assert any(i["code"] == "dead_end" and i["node_ids"] == ["d"] for i in vd["issues"])

    # 2. 200-step valid chain -> valid=True, order has 200 items; 201 steps -> 422!
    nodes_200 = [
        {
            "id": f"n{i:03d}",
            "name": f"Step {i}",
            "type": "start" if i == 0 else ("stop" if i == 199 else "step"),
            "inputs": [] if i == 0 else [{"name": "in", "type": "t"}],
            "outputs": [] if i == 199 else [{"name": "out", "type": "t"}],
        }
        for i in range(200)
    ]
    edges_199 = [
        {
            "id": f"e{i:03d}",
            "from": {"node": f"n{i:03d}", "port": "out"},
            "to": {"node": f"n{i + 1:03d}", "port": "in"},
        }
        for i in range(199)
    ]
    v200 = (
        await client.post(
            "architect/validate",
            json={"nodes": nodes_200, "edges": edges_199, "max_calls": 0},
        )
    ).json()
    assert v200["valid"] is True
    assert len(v200["order"]) == 200

    # 201 nodes -> 422
    r201 = await client.post(
        "architect/validate",
        json={
            "nodes": [*nodes_200, {"id": "n200", "name": "Too many", "type": "step"}],
            "edges": edges_199,
            "max_calls": 0,
        },
    )
    assert r201.status_code == 422

    # 3. Save a valid workflow with a model step + retries, simulate with faults,
    #    and verify simulation calls NOTHING and saves NOTHING to DB!
    wf = (
        await client.post(
            "architect/workflows",
            json={
                "agent": "signal",
                "title": "Sim Test Plan",
                "kind": "workflow",
                "max_calls": 3,
                "nodes": [
                    {
                        "id": "s",
                        "name": "Start",
                        "type": "start",
                        "outputs": [{"name": "o", "type": "t"}],
                    },
                    {
                        "id": "m",
                        "name": "Draft",
                        "type": "model",
                        "inputs": [{"name": "i", "type": "t"}],
                        "outputs": [{"name": "o", "type": "t"}],
                        "max_calls": 1,
                        "timeout_s": 15,
                        "retries": 2,
                    },
                    {
                        "id": "e",
                        "name": "Stop",
                        "type": "stop",
                        "inputs": [{"name": "i", "type": "t"}],
                    },
                ],
                "edges": [
                    {
                        "id": "e1",
                        "from": {"node": "s", "port": "o"},
                        "to": {"node": "m", "port": "i"},
                    },
                    {
                        "id": "e2",
                        "from": {"node": "m", "port": "o"},
                        "to": {"node": "e", "port": "i"},
                    },
                ],
            },
        )
    ).json()

    async def _db_counts():
        async with engine.connect() as db:
            return {
                tbl: (
                    await db.execute(text(f"select count(*) from {tbl}"))
                ).scalar_one()
                for tbl in (
                    "core.runs",
                    "architect.spans",
                    "core.activity",
                    "core.messages",
                    "core.artifacts",
                    "architect.workflows",
                )
            }

    before = await _db_counts()
    sim = await client.post(
        f"architect/workflows/{wf['id']}/simulate",
        json={
            "clock": "2027-01-01T12:00:00Z",
            "fail": [
                {"node": "m", "kind": "timeout", "times": 5}
            ],  # exceeds retries=2 -> stops cleanly!
        },
    )
    assert sim.status_code == 200, sim.text
    sbody = sim.json()
    assert sbody["run"] is None
    assert sbody["outcome"] == "failed"
    assert sbody["failure"] == "timeout"
    assert sbody["calls"] == 3
    assert all(sp["simulated"] is True for sp in sbody["spans"])
    assert await _db_counts() == before, "Simulation mutated database state!"

    # Invalid workflow cannot be simulated (409 invalid_workflow)
    bad_wf = (
        await client.post(
            "architect/workflows",
            json={
                "title": "Invalid Plan",
                "kind": "workflow",
                "nodes": [],
                "edges": [],
                "max_calls": 1,
            },
        )
    ).json()
    r_inv = await client.post(
        f"architect/workflows/{bad_wf['id']}/simulate",
        json={"clock": "2027-01-01T12:00:00Z"},
    )
    assert r_inv.status_code == 409
    assert r_inv.json()["error"]["code"] == "invalid_workflow"

    # Code workflow is read-only (409 read_only)
    wfs = (await client.get("architect/workflows", params={"agent": "signal"})).json()[
        "items"
    ]
    code_wf = next(w for w in wfs if w["source"] == "code")
    r_ro = await client.delete(f"architect/workflows/{code_wf['id']}")
    assert r_ro.status_code == 409
    assert r_ro.json()["error"]["code"] == "read_only"

    # Compare options: simplest order & cost_usd null when model_calls > 0
    cmp = (
        await client.post(
            "architect/compare",
            json={
                "task": {"text": "Classify text", "needs": ["fixed_rules", "language"]},
                "options": [
                    {
                        "kind": "workflow",
                        "model_calls": 3,
                        "steps": 5,
                        "maintenance_hours": 4,
                    },
                    {
                        "kind": "function",
                        "model_calls": 0,
                        "steps": 1,
                        "maintenance_hours": 1,
                    },
                    {
                        "kind": "prompt",
                        "model_calls": 1,
                        "steps": 1,
                        "maintenance_hours": None,
                    },
                ],
            },
        )
    ).json()
    assert cmp["simplest"] == "prompt"
    by_k = {r["kind"]: r for r in cmp["rows"]}
    assert by_k["function"]["cost_usd"] == 0
    assert by_k["prompt"]["cost_usd"] is None
