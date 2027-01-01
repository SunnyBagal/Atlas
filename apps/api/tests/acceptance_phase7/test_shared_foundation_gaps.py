"""Phase 7 audit: Shared Foundation requirements lacking dedicated tests.

Tests that expose a real fault are intentionally left failing (per T-801).
"""

import json
from datetime import UTC, datetime, timedelta

from atlas import demo as core_demo
from atlas.agents.helm import demo as helm_demo
from atlas.agents.radar import demo as radar_demo
from atlas.agents.signal import demo as signal_demo
from atlas.core import auth, chat
from atlas.core.db import engine, execute
from atlas.core.models import Usage
from atlas.core.records import retrieve


async def test_auth_origin_csrf_and_session_rate_limit(client):
    """Cookie writes require matching Origin + valid CSRF; POST /session rate limits."""
    token = client.headers.pop("authorization")[7:]
    auth.attempts.clear()
    try:
        # Wrong token fails with 401 and counts toward rate limit (10/min).
        for _ in range(10):
            r = await client.post(
                "session",
                json={"token": "wrong-synthetic-token"},
                headers={"origin": "http://localhost:8000"},
            )
            assert r.status_code == 401
        limited = await client.post(
            "session",
            json={"token": token},
            headers={"origin": "http://localhost:8000"},
        )
        assert limited.status_code == 429
        assert limited.json()["error"]["code"] == "rate_limited"
    finally:
        auth.attempts.clear()

    # Valid sign-in with matching Origin returns HttpOnly cookie + CSRF token.
    signed = await client.post(
        "session",
        json={"token": token},
        headers={"origin": "http://localhost:8000"},
    )
    assert signed.status_code == 200
    csrf = signed.json()["csrf_token"]

    # Wrong CSRF token -> 403 code=csrf.
    bad_csrf = await client.patch(
        "preferences",
        json={"version": 1, "theme": "light"},
        headers={
            "origin": "http://localhost:8000",
            "X-CSRF-Token": "not-the-real-csrf",
        },
    )
    assert bad_csrf.status_code == 403
    assert bad_csrf.json()["error"]["code"] == "csrf"

    # Valid CSRF token but mismatched Origin -> 403.
    bad_origin = await client.patch(
        "preferences",
        json={"version": 1, "theme": "light"},
        headers={
            "origin": "http://evil.invalid",
            "X-CSRF-Token": csrf,
        },
    )
    assert bad_origin.status_code == 403

    # Matching Origin + valid CSRF succeeds.
    ok = await client.patch(
        "preferences",
        json={"version": 1, "theme": "light"},
        headers={
            "origin": "http://localhost:8000",
            "X-CSRF-Token": csrf,
        },
    )
    assert ok.status_code == 200 and ok.json()["version"] == 2


async def test_memory_lifecycle_contradictions_validity_and_sensitivity(client):
    """Memory supports edit/delete/export, flags contradictions as disputed, and respects validity & sensitivity."""
    first = await client.post(
        "memories",
        json={
            "kind": "preference",
            "subject": "Editor preference",
            "claim": "Uses dark theme on laptop",
            "allowed_agents": ["forge"],
        },
    )
    assert first.status_code == 200
    m1 = first.json()
    assert m1["status"] == "confirmed" and m1["version"] == 1

    # Contradicting an existing confirmed memory must NOT silently merge or delete it.
    second = await client.post(
        "memories",
        json={
            "kind": "preference",
            "subject": "editor preference",
            "claim": "Uses light theme on laptop",
            "allowed_agents": ["forge"],
        },
    )
    assert second.status_code == 200
    m2 = second.json()
    assert m2["status"] == "disputed"
    assert m2["conflicts_with_id"] == m1["id"]

    # Episodic memory auto-populates valid_to (~180d).
    ep = (
        await client.post(
            "memories",
            json={
                "kind": "episodic",
                "subject": "Workshop note",
                "claim": "Practiced grouped bootstrap",
                "allowed_agents": ["forge"],
            },
        )
    ).json()
    assert ep["valid_to"] is not None

    # Expired and future memories are excluded from agent retrieval.
    past = (datetime.now(UTC) - timedelta(days=2)).isoformat()
    future = (datetime.now(UTC) + timedelta(days=2)).isoformat()
    await client.post(
        "memories",
        json={
            "kind": "semantic",
            "subject": "Expired fact",
            "claim": "Old schedule",
            "allowed_agents": ["forge"],
            "valid_to": past,
        },
    )
    await client.post(
        "memories",
        json={
            "kind": "semantic",
            "subject": "Future fact",
            "claim": "Upcoming schedule",
            "allowed_agents": ["forge"],
            "valid_from": future,
        },
    )

    # Private memory is excluded from retrieve() even if forge is listed.
    priv = (
        await client.post(
            "memories",
            json={
                "kind": "semantic",
                "subject": "Private vault note",
                "claim": "Private detail only for owner",
                "sensitivity": "private",
                "allowed_agents": ["forge"],
            },
        )
    ).json()

    async with engine.connect() as db:
        found = await retrieve(db, "forge")
    subjects = {row["subject"] for row in found}
    assert "Editor preference" in subjects
    assert "Workshop note" in subjects
    assert "Expired fact" not in subjects
    assert "Future fact" not in subjects
    assert "Private vault note" not in subjects
    # Disputed memory is not retrieved until confirmed.
    assert not any(row["claim"] == "Uses light theme on laptop" for row in found)

    # Optimistic locking on PATCH and deletion.
    edited = await client.patch(
        f"memories/{m1['id']}",
        json={"version": 1, "claim": "Uses dark theme everywhere"},
    )
    assert edited.status_code == 200 and edited.json()["version"] == 2
    stale = await client.patch(
        f"memories/{m1['id']}",
        json={"version": 1, "claim": "Stale overwrite"},
    )
    assert stale.status_code == 409

    # Export returns NDJSON lines including normal memories.
    exported = await client.get("memories/export")
    assert exported.status_code == 200
    rows = [json.loads(line) for line in exported.text.splitlines() if line.strip()]
    assert any(r["id"] == m1["id"] for r in rows)

    # Delete removes memory immediately.
    assert (await client.delete(f"memories/{m1['id']}")).status_code == 204
    assert (await client.delete(f"memories/{priv['id']}")).status_code == 204
    async with engine.connect() as db:
        assert not any(r["id"] == m1["id"] for r in await retrieve(db, "forge"))


async def test_audit_log_is_append_only_and_retention_filters_old_messages(
    client, run_job
):
    """Audit trail has no edit/delete routes; retention_days hides older messages from chat."""
    # Audit log cannot be edited or deleted via API.
    act = (await client.get("activity")).json()["items"]
    assert isinstance(act, list)
    assert (await client.delete("activity")).status_code == 405
    if act:
        aid = act[0]["id"]
        assert (await client.patch(f"activity/{aid}", json={})).status_code in (
            404,
            405,
        )
        assert (await client.delete(f"activity/{aid}")).status_code in (404, 405)

    # Configure mock profile and send a chat message, then age it beyond retention_days.
    await client.put(
        "model-profiles/balanced",
        json={"provider": "mock", "model": "mock", "version": 1},
    )
    sess = (await client.post("agents/forge/sessions")).json()
    turn = (
        await client.post(
            f"sessions/{sess['id']}/messages",
            json={"content": "Old message before retention window"},
        )
    ).json()
    await run_job(client, turn["run"]["id"])
    assert (
        len((await client.get(f"sessions/{sess['id']}/messages")).json()["items"]) == 2
    )

    # Set retention_days=7 and age messages to 10 days ago.
    p = (await client.get("preferences")).json()
    assert (
        await client.patch(
            "preferences", json={"version": p["version"], "retention_days": 7}
        )
    ).status_code == 200
    async with engine.begin() as db:
        await execute(
            db,
            "update core.messages set created_at = now() - interval '10 days' where session_id = :s",
            s=sess["id"],
        )
    visible = (await client.get(f"sessions/{sess['id']}/messages")).json()["items"]
    assert visible == []


async def test_chat_daily_token_budget_and_max_calls_enforced(
    client, run_job, monkeypatch
):
    """Chat runner enforces both daily_token_budget and max_calls_per_run."""
    async with engine.begin() as db:
        await execute(
            db,
            "update core.model_profiles set provider='ollama', model='synthetic', version=2 where profile='balanced'",
        )

    # 1. Exhaust daily_token_budget (set to 10 tokens).
    p = (await client.get("preferences")).json()
    p = (
        await client.patch(
            "preferences",
            json={"version": p["version"], "daily_token_budget": 10},
        )
    ).json()

    called = []

    async def fake_complete(profile, messages, max_tokens):
        called.append(max_tokens)
        return '{"summary": "Should not run"}', Usage(
            calls=1, input_tokens=5, output_tokens=5, cost_usd=0
        )

    monkeypatch.setattr(chat, "complete", fake_complete)
    sess = (await client.post("agents/forge/sessions")).json()
    turn = (
        await client.post(
            f"sessions/{sess['id']}/messages",
            json={"content": "Budget check"},
        )
    ).json()
    failed = await run_job(client, turn["run"]["id"], expected="failed")
    assert failed["failure"] == "budget"
    assert called == []

    # 2. Restore token budget, set max_calls_per_run=1, return tool request -> stops after 1 call.
    p = (
        await client.patch(
            "preferences",
            json={
                "version": p["version"],
                "daily_token_budget": 50000,
                "max_calls_per_run": 1,
            },
        )
    ).json()

    async def tool_only(profile, messages, max_tokens):
        called.append(max_tokens)
        return '{"tool": "read_skill_graph"}', Usage(
            calls=1, input_tokens=20, output_tokens=10, cost_usd=0
        )

    monkeypatch.setattr(chat, "complete", tool_only)
    turn2 = (
        await client.post(
            f"sessions/{sess['id']}/messages",
            json={"content": "Call limit check"},
        )
    ).json()
    failed2 = await run_job(client, turn2["run"]["id"], expected="failed")
    assert failed2["failure"] == "budget"
    assert failed2["usage"]["calls"] == 1
    assert len(called) == 1


async def test_offline_mode_deterministic_features_work_without_ollama(client):
    """With Ollama unreachable (127.0.0.1:9), health degrades honestly and deterministic APIs work."""
    health = (await client.get("health")).json()
    assert health["db"] is True
    assert health["models"]["status"] == "unreachable"

    providers = (await client.get("providers")).json()["items"]
    ollama = next(p for p in providers if p["id"] == "ollama")
    assert ollama["reachable"] is False

    # Deterministic features work fully offline across agents:
    # HELM rough plan, VECTOR parse, SIGNAL manual draft, FOUNDRY brief, RADAR estimate, LOOM validate.
    t = await client.post(
        "chief/tasks",
        json={"title": "Offline task", "status": "open", "finish_condition": "Done"},
    )
    assert t.status_code == 200
    plan = await client.post("chief/plans/propose", json={"date": "2027-06-07"})
    assert plan.status_code == 200 and plan.json()["rough"] is True

    parsed = await client.post(
        "career/jobs/parse",
        json={"text": "ML Engineer at LocalCo\nRequirements:\n- PyTorch"},
    )
    assert parsed.status_code == 200 and len(parsed.json()["jobs"]) == 1

    draft = await client.post(
        "content/drafts",
        json={"format": "post", "blocks": [{"text": "Offline note without numbers."}]},
    )
    assert draft.status_code == 200

    val = await client.post(
        "architect/validate",
        json={
            "nodes": [
                {
                    "id": "s",
                    "name": "Start",
                    "type": "start",
                    "outputs": [{"name": "out", "type": "text"}],
                    "max_calls": 1,
                },
                {
                    "id": "e",
                    "name": "Stop",
                    "type": "stop",
                    "inputs": [{"name": "in", "type": "text"}],
                    "max_calls": 1,
                },
            ],
            "edges": [
                {
                    "id": "e1",
                    "from": {"node": "s", "port": "out"},
                    "to": {"node": "e", "port": "in"},
                }
            ],
            "max_calls": 2,
        },
    )
    assert val.status_code == 200 and val.json()["valid"] is True


async def test_demo_reset_command_clears_all_agents_demo_data_without_deleting_real_data(
    client,
):
    """scripts/reset-demo.sh (atlas.demo.reset) must clear is_demo across ALL agents,
    not only LENS, while preserving real owner records.
    """
    # Seed demo data in LENS, HELM, SIGNAL, RADAR.
    async with engine.begin() as db:
        await core_demo.seed_demo(db)
        await helm_demo.seed_demo(db)
        await signal_demo.seed_demo(db)
        await radar_demo.seed_demo(db)

    # Create one real record in each of those agents.
    real_task = (
        await client.post(
            "chief/tasks",
            json={
                "title": "Real owner task",
                "status": "open",
                "finish_condition": "Done",
            },
        )
    ).json()
    real_idea = (
        await client.post(
            "content/ideas",
            json={"title": "Real owner idea", "note": "Real note"},
        )
    ).json()
    real_dec = (
        await client.post(
            "intel/decisions",
            json={
                "question": "Real owner decision?",
                "workaround": "Manual",
                "hypothesis": "Saves time",
                "objective": {"personal": 100, "learning": 0, "market": 0},
            },
        )
    ).json()
    real_ds = (
        await client.post(
            "eval/datasets",
            json={
                "name": "Real owner dataset",
                "origin": "observed",
                "format": "csv",
                "content": "id,expected,a,b\nr1,1,1,1\n",
            },
        )
    ).json()

    # Run the single demo-reset command implementation (what scripts/reset-demo.sh runs).
    await core_demo.reset()

    # Real records must all survive.
    assert any(
        t["id"] == real_task["id"]
        for t in (await client.get("chief/tasks")).json()["items"]
    )
    assert any(
        i["id"] == real_idea["id"]
        for i in (await client.get("content/ideas")).json()["items"]
    )
    assert any(
        d["id"] == real_dec["id"]
        for d in (await client.get("intel/decisions")).json()["items"]
    )
    assert any(
        d["id"] == real_ds["id"]
        for d in (await client.get("eval/datasets")).json()["items"]
    )

    # Demo records from HELM, SIGNAL, and RADAR must also be cleared by reset-demo.sh.
    helm_demo_left = [
        t for t in (await client.get("chief/tasks")).json()["items"] if t["is_demo"]
    ]
    signal_demo_left = [
        i for i in (await client.get("content/ideas")).json()["items"] if i["is_demo"]
    ]
    radar_demo_left = [
        d for d in (await client.get("intel/decisions")).json()["items"] if d["is_demo"]
    ]
    assert helm_demo_left == [], (
        f"HELM demo rows survived reset-demo: {len(helm_demo_left)}"
    )
    assert signal_demo_left == [], (
        f"SIGNAL demo rows survived reset-demo: {len(signal_demo_left)}"
    )
    assert radar_demo_left == [], (
        f"RADAR demo rows survived reset-demo: {len(radar_demo_left)}"
    )


async def test_demo_data_excluded_from_personal_metrics(client):
    """Demo data is excluded from personal metrics
    (HELM weekly review, VECTOR application stats, SIGNAL content analytics).
    """
    # 1. HELM weekly review must exclude is_demo tasks.
    async with engine.begin() as db:
        await helm_demo.seed_demo(db)
    demo_tasks = [
        t for t in (await client.get("chief/tasks")).json()["items"] if t["is_demo"]
    ]
    assert demo_tasks
    # Complete one demo task this week.
    await client.post(
        f"chief/tasks/{demo_tasks[0]['id']}/complete",
        json={"evidence": "Demo done", "minutes": 45},
    )
    today_str = (await client.get("chief/today")).json()["date"]
    from datetime import date

    d = date.fromisoformat(today_str)
    monday = (d - timedelta(days=d.weekday())).isoformat()
    review = (await client.post("chief/reviews", json={"week_start": monday})).json()

    # 2. VECTOR stats must exclude is_demo jobs/applications.
    job = (
        await client.post(
            "career/jobs",
            json={
                "title": "Demo Role",
                "employer": "DemoCo",
                "description": "Synthetic",
            },
        )
    ).json()
    async with engine.begin() as db:
        await execute(
            db, "update career.jobs set is_demo=true where id=:i", i=job["id"]
        )
    app = (await client.post("career/applications", json={"job_id": job["id"]})).json()
    await client.post(
        f"career/applications/{app['id']}/events",
        json={"to": "applied", "on": today_str},
    )
    stats = (await client.get("career/stats")).json()

    # 3. SIGNAL analytics must exclude is_demo publications.
    pub = (
        await client.post(
            "content/publications",
            json={
                "platform": "x",
                "url": "https://x.com/demo/status/9999990001",
                "published_on": today_str,
                "text_changed": False,
            },
        )
    ).json()
    async with engine.begin() as db:
        await execute(
            db, "update content.publications set is_demo=true where id=:i", i=pub["id"]
        )
    analytics = (await client.get("content/analytics")).json()

    failures = []
    if review["facts"]["completed"] != 0 or review["facts"]["commitments_total"] != 0:
        failures.append(f"HELM weekly review counted is_demo tasks: {review['facts']}")
    if stats["applied"] != 0:
        failures.append(f"VECTOR stats counted is_demo application: {stats}")
    if analytics["posts"] != []:
        failures.append(
            f"SIGNAL analytics counted is_demo publication: {len(analytics['posts'])}"
        )
    assert not failures, "; ".join(failures)
