"""Parts E & F (T-503): Phase 6 Full Chain (run twice) & 008 -> 009 Upgrade Verification.

Part E (The chain of phase 6, v5 & v5.2):
- Failing SIGNAL chat run -> trace shows where -> owner label -> proposal with prediction
  -> draft revision (prompt change) -> diff -> LENS comparison linked -> request approval
  -> NOTHING changes before approval -> approve -> active -> real queued chat run on new
  version sees the new prompt (while a run queued before keeps the old one) -> rollback
  -> next run uses the old version again.
- Second case (v5.2 #2): budget change promoted on SIGNAL reaches a real SIGNAL draft job!
- Run the entire chain TWICE sequentially in the same database without resets.

Part F (Upgrade from 008 to 009 + seed):
- Create a fresh isolated database `<ATLAS_TEST_DB>_up` at migration `008`.
- Populate rows across EVERY agent & schema (`core`, `learn`, `eval`, `career`, `chief`,
  `content`, `build`, `research`, `intel`, plus an old pre-009 `core.runs` row).
- Snapshot exact row counts of every pre-009 table.
- Upgrade `008 -> 009` (`alembic upgrade head`) and run `atlas.seed.seed`.
- Verify every pre-009 user table has the exact same number of rows as before (apart from
  what 009/LOOM seed adds in `core.agents`, `core.prompt_versions`, `core.providers`,
  `core.model_profiles`, `learn.curricula`, `learn.skills`), and every agent answers 200
  with its pre-upgrade records intact (plus old pre-009 run readable in LOOM traces).
- Drop `<ATLAS_TEST_DB>_up` in teardown.
"""

import json
import os
import subprocess
from pathlib import Path
from uuid import UUID

import httpx
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

from atlas.agents.forge.curriculum import import_curriculum
from atlas.core import assist as core_assist
from atlas.core import chat as core_chat
from atlas.core.db import DATA, WORKSPACE, engine
from atlas.core.models import Usage
from atlas.main import app
from atlas.seed import seed, token_file

from .conftest import create_lens_comparison

REPO_ROOT = Path(__file__).resolve().parents[4]
API_DIR = REPO_ROOT / "apps" / "api"
VENV_ALEMBIC = API_DIR / ".venv" / "bin" / "alembic"
PG_BIN = Path("/opt/homebrew/opt/postgresql@17/bin")


async def _active_rev(client, agent: str = "signal") -> dict:
    revs = (await client.get("architect/revisions", params={"agent": agent})).json()[
        "items"
    ]
    return next(r for r in revs if r["status"] == "active")


async def _run_chain_once(client, run_job, monkeypatch, run_idx: int) -> None:
    # 1. Failing SIGNAL chat run
    async def fail_complete(profile, msgs, maximum):
        raise RuntimeError(f"Simulated provider failure {run_idx}")

    monkeypatch.setattr(core_chat, "complete", fail_complete)
    sess = (await client.post("agents/signal/sessions")).json()
    t_fail = (
        await client.post(
            f"sessions/{sess['id']}/messages",
            json={"content": f"Chain {run_idx}: draft a post"},
        )
    ).json()
    fail_run_id = t_fail["run"]["id"]
    await run_job(client, fail_run_id, expected="failed")

    # 2. Trace shows failure + model span
    tr = (await client.get(f"architect/traces/{fail_run_id}")).json()
    assert tr["failure"] == "model_error"
    assert any(s["kind"] == "model" and s["state"] == "failed" for s in tr["spans"])

    # 3. Label + Proposal with prediction
    lbl = await client.post(
        "architect/labels",
        json={
            "run_id": fail_run_id,
            "failure": "model_error",
            "note": f"Chain {run_idx}",
        },
    )
    assert lbl.status_code == 200
    prop = (
        await client.post(
            "architect/proposals",
            json={
                "agent": "signal",
                "failure_run_ids": [fail_run_id],
                "diagnosis": f"Chain {run_idx} chat prompt unclear",
                "change": "Add concise format guidance",
                "prediction": "Next chat run succeeds with concise output",
                "competing_explanation": "Transient provider error",
                "evaluation_plan": "Compare in LENS",
                "rollback": "Roll back to previous active revision",
            },
        )
    ).json()
    assert prop["note"] is None

    # 4. Draft revision + diff + link LENS comparison
    old_active = await _active_rev(client, "signal")
    marker = f"CHAIN_PROMOTED_PROMPT_{run_idx}"
    draft = (
        await client.post(
            "architect/revisions",
            json={"agent": "signal", "from_id": old_active["id"]},
        )
    ).json()
    draft = (
        await client.patch(
            f"architect/revisions/{draft['id']}",
            json={
                "expected_sha256": draft["sha256"],
                "prompt": old_active["prompt"] + "\n" + marker,
                "note": f"Chain {run_idx} prompt update",
            },
        )
    ).json()
    diff = (
        await client.get(
            "architect/diff", params={"a": old_active["id"], "b": draft["id"]}
        )
    ).json()
    assert any(p["kind"] == "new" and marker in p["text"] for p in diff["prompt"])

    cmp = await create_lens_comparison(
        client,
        run_job,
        a_config={"revision_sha256": old_active["sha256"]},
        b_config={"revision_sha256": draft["sha256"]},
        passing=True,
        contract_name=f"Chain Contract {run_idx}",
    )
    ev = await client.post(
        f"architect/revisions/{draft['id']}/evaluation",
        json={"comparison_id": cmp["id"]},
    )
    assert ev.status_code == 200 and ev.json()["blockers"] == []

    # 5. Request approval -> NOTHING changes before approval!
    app_req = (
        await client.post(f"architect/revisions/{draft['id']}/request", json={})
    ).json()
    assert (await _active_rev(client, "signal"))["id"] == old_active["id"]

    # Queue a chat run BEFORE approval -> MUST keep old_active even after promotion!
    t_before = (
        await client.post(
            f"sessions/{sess['id']}/messages",
            json={"content": f"Before approval {run_idx}"},
        )
    ).json()
    assert t_before["run"]["revision_id"] == old_active["id"]

    # 6. Approve -> draft becomes active!
    dec = await client.post(
        f"approvals/{app_req['id']}/decision",
        json={"decision": "approve", "payload_hash": app_req["payload_hash"]},
    )
    assert dec.status_code == 200 and dec.json()["status"] == "approved"
    assert (await _active_rev(client, "signal"))["id"] == draft["id"]

    # Queue a chat run AFTER approval -> uses promoted draft!
    t_after = (
        await client.post(
            f"sessions/{sess['id']}/messages",
            json={"content": f"After approval {run_idx}"},
        )
    ).json()
    assert t_after["run"]["revision_id"] == draft["id"]

    # Execute BOTH queued runs and verify exact system prompts!
    seen: list[str] = []

    async def capture_complete(profile, msgs, maximum):
        seen.append(msgs[0]["content"])
        return json.dumps(
            {"summary": "OK", "assumptions": [], "uncertainties": []}
        ), Usage(calls=1, input_tokens=10, output_tokens=5, cost_usd=0.0)

    monkeypatch.setattr(core_chat, "complete", capture_complete)
    await run_job(client, t_before["run"]["id"])
    await run_job(client, t_after["run"]["id"])
    assert marker not in seen[0], "Run queued BEFORE approval saw the promoted prompt!"
    assert marker in seen[1], (
        "Run queued AFTER approval did NOT see the promoted prompt!"
    )

    # 7. Rollback -> next run uses old_active again!
    rb = await client.post(
        "architect/agents/signal/rollback",
        json={
            "to_revision_id": old_active["id"],
            "expected_active_id": draft["id"],
            "reason": f"Chain {run_idx} rollback check",
        },
    )
    assert rb.status_code == 200, rb.text
    assert (await _active_rev(client, "signal"))["id"] == old_active["id"]

    t_rb = (
        await client.post(
            f"sessions/{sess['id']}/messages",
            json={"content": f"After rollback {run_idx}"},
        )
    ).json()
    assert t_rb["run"]["revision_id"] == old_active["id"]
    await run_job(client, t_rb["run"]["id"])
    assert marker not in seen[2], "Run after rollback still saw rolled-back prompt!"


async def test_phase6_chain_runs_twice_and_budget_change_reaches_signal_draft(
    client, run_job, monkeypatch
):
    # Run the entire chat chain TWICE sequentially without resets
    await _run_chain_once(client, run_job, monkeypatch, 1)
    await _run_chain_once(client, run_job, monkeypatch, 2)

    # Second case (v5.2 #2): promote a BUDGET change (max_calls=1, timeout_s=45) on SIGNAL
    # and prove it reaches a real SIGNAL draft job (content_draft)!
    cur = await _active_rev(client, "signal")
    b_draft = (
        await client.post(
            "architect/revisions", json={"agent": "signal", "from_id": cur["id"]}
        )
    ).json()
    b_draft = (
        await client.patch(
            f"architect/revisions/{b_draft['id']}",
            json={
                "expected_sha256": b_draft["sha256"],
                "budget": {"max_calls": 1, "max_tokens": 2048, "timeout_s": 45},
            },
        )
    ).json()
    app = (
        await client.post(
            f"architect/revisions/{b_draft['id']}/request",
            json={
                "without_evaluation_reason": "Verify budget change reaches SIGNAL draft"
            },
        )
    ).json()
    assert (
        await client.post(
            f"approvals/{app['id']}/decision",
            json={"decision": "approve", "payload_hash": app["payload_hash"]},
        )
    ).status_code == 200

    # Create a SIGNAL idea and generate a draft -> job gets revision_id=b_draft and timeout_s=45!
    idea = (
        await client.post(
            "content/ideas",
            json={"title": "Budget test idea", "note": "Observe budget"},
        )
    ).json()
    idea = (
        await client.patch(
            f"content/ideas/{idea['id']}",
            json={"version": idea["version"], "privacy": "ok_to_publish"},
        )
    ).json()
    gen = await client.post(
        f"content/ideas/{idea['id']}/drafts",
        json={"format": "post"},
    )
    assert gen.status_code == 202, gen.text
    run_id = gen.json()["run"]["id"]
    assert gen.json()["run"]["revision_id"] == b_draft["id"]

    async with engine.connect() as db:
        timeout_s = (
            await db.execute(
                text("select timeout_s from core.jobs where run_id = :r"),
                {"r": UUID(run_id)},
            )
        ).scalar_one()
    assert timeout_s == 45

    # Also verify max_calls=1 from b_draft stops a repair attempt in assist.ask!
    calls = {"n": 0}

    async def bad_json_complete(profile, msgs, maximum):
        calls["n"] += 1
        return "not valid json", Usage(
            calls=1, input_tokens=10, output_tokens=5, cost_usd=0.0
        )

    monkeypatch.setattr(core_assist, "complete", bad_json_complete)
    draft_id = gen.json()["draft"]["id"]
    async with engine.begin() as db:
        await db.execute(
            text("update content.drafts set is_mock = false where id = :d"),
            {"d": UUID(draft_id)},
        )
        await db.execute(
            text(
                "update core.jobs set payload = jsonb_set(payload, '{profile,provider}', '\"ollama\"') where run_id = :r"
            ),
            {"r": UUID(run_id)},
        )
    await run_job(client, run_id, expected="failed")
    assert calls["n"] == 1, (
        f"Expected max_calls=1 budget to cap calls at 1, saw {calls['n']}"
    )


# ---------------------------------------------------------------------------
# F. Upgrade from 008 to the newest version + seed preserves every table's row counts & API reads
# ---------------------------------------------------------------------------


async def test_upgrade_from_008_to_newest_and_seed_preserves_all_agents(monkeypatch):
    up_db = os.environ["ATLAS_TEST_DB"] + "_up"
    assert up_db.startswith("atlas_test")
    pw = (REPO_ROOT / ".data" / "db-password").read_text().strip()
    pg_env = dict(os.environ)
    pg_env.update(
        PGHOST="127.0.0.1",
        PGPORT="5433",
        PGUSER="atlas",
        PGPASSWORD=pw,
    )

    def psql(db: str, sql: str) -> str:
        res = subprocess.run(
            [
                str(PG_BIN / "psql"),
                "-XAt",
                "-v",
                "ON_ERROR_STOP=1",
                "-d",
                db,
                "-c",
                sql,
            ],
            env=pg_env,
            capture_output=True,
            text=True,
            check=True,
        )
        return res.stdout.strip()

    def createdb(db: str) -> None:
        subprocess.run(
            [str(PG_BIN / "createdb"), "--no-password", db],
            env=pg_env,
            check=True,
            capture_output=True,
        )

    def run_alembic(*args: str) -> None:
        env = dict(os.environ)
        env.pop("ATLAS_DATABASE_URL", None)
        env["ATLAS_DB"] = up_db
        env["ATLAS_DATA"] = str(REPO_ROOT / ".data")
        env["OLLAMA_BASE_URL"] = "http://127.0.0.1:9"
        res = subprocess.run(
            [str(VENV_ALEMBIC), *args],
            cwd=API_DIR,
            env=env,
            capture_output=True,
            text=True,
            check=False,
        )
        assert res.returncode == 0, f"alembic {args} failed: {res.stderr}\n{res.stdout}"

    count_sql = """
    SELECT table_schema || '.' || table_name || '|' ||
           (xpath('/row/cnt/text()', query_to_xml(format('SELECT count(*) AS cnt FROM %I.%I', table_schema, table_name), false, true, '')))[1]::text
    FROM information_schema.tables
    WHERE table_type = 'BASE TABLE'
      AND table_schema NOT IN ('pg_catalog', 'information_schema', 'architect')
      AND table_name <> 'alembic_version'
    ORDER BY table_schema, table_name;
    """

    def table_counts() -> dict[str, int]:
        out = psql(up_db, count_sql)
        return {
            line.split("|")[0]: int(line.split("|")[1])
            for line in out.splitlines()
            if "|" in line
        }

    up_engine = create_async_engine(
        f"postgresql+asyncpg://atlas:{pw}@127.0.0.1:5433/{up_db}"
    )
    try:
        newest = max(
            f.name[:3] for f in (API_DIR / "migrations/versions").glob("[0-9]*.py")
        )
        # 1. Create fresh DB at 008
        psql("postgres", f"DROP DATABASE IF EXISTS {up_db} WITH (FORCE);")
        createdb(up_db)
        psql(up_db, "CREATE EXTENSION IF NOT EXISTS vector;")
        run_alembic("upgrade", "008")
        assert psql(up_db, "SELECT version_num FROM public.alembic_version;") == "008"

        # 2. Populate realistic pre-009 rows across EVERY schema (core..intel) + pre-009 run!
        psql(
            up_db,
            f"""
            INSERT INTO core.workspaces(id, name) VALUES ('{WORKSPACE}', 'Atlas');
            INSERT INTO core.profiles(name) VALUES ('Sunny');
            INSERT INTO core.preferences(settings) VALUES ('{{"theme":"dark","time_zone":"UTC","retention_days":90,"daily_token_budget":200000,"max_calls_per_run":3,"blood_flags":{{"lens":false}}}}'::jsonb);
            INSERT INTO core.agents(slug, manifest) VALUES
              ('forge', '{{"slug":"forge","name":"FORGE","status":"active","model_profile":"balanced","tools":[],"budget":{{"max_calls":4,"max_tokens":8192,"timeout_s":120}}}}'::jsonb),
              ('signal', '{{"slug":"signal","name":"SIGNAL","status":"active","model_profile":"balanced","tools":[],"budget":{{"max_calls":4,"max_tokens":8192,"timeout_s":120}}}}'::jsonb);
            INSERT INTO core.prompt_versions(agent, version, hash, body) VALUES
              ('forge', 1, repeat('a', 64), 'Old forge prompt'),
              ('signal', 1, repeat('b', 64), 'Old signal prompt');
            INSERT INTO core.runs(agent, kind, title, status, prompt_version, duration_ms, started_at, finished_at)
              VALUES ('signal', 'chat', 'Pre-009 Historical Run', 'succeeded', 1, 1500, now() - interval '2 days', now() - interval '2 days' + interval '1.5 seconds');
            INSERT INTO eval.datasets(name, origin, is_demo, notes)
              VALUES ('Upgrade Eval DS', 'synthetic', false, 'pre-009');
            INSERT INTO career.skills(name) VALUES ('Upgrade Skill');
            INSERT INTO chief.tasks(title, finish_condition, status)
              VALUES ('Upgrade Chief Task', 'Survives 009', 'open');
            INSERT INTO content.ideas(title, note, privacy, status)
              VALUES ('Upgrade Signal Idea', 'Pre-009 note', 'ok_to_publish', 'inbox');
            INSERT INTO build.products(name, outcome, status)
              VALUES ('Upgrade Foundry Product', 'Survives 009', 'active');
            INSERT INTO research.papers(title, authors, kind, source, publication_status, read, topics)
              VALUES ('Upgrade Prism Paper', ARRAY['Ada Example'], 'article', 'manual', 'current', 'unread', ARRAY['ops']);
            INSERT INTO research.versions(paper_id, label)
              SELECT id, 'Metadata' FROM research.papers WHERE title = 'Upgrade Prism Paper';
            INSERT INTO intel.decisions(question, audience, situation, outcome, personal, learning, market, hypothesis)
              VALUES ('Upgrade Radar Decision?', 'Owner', 'Local', 'Preserved', 100, 0, 0, 'Survives 009');
            """,
        )
        # Seed curriculum at 008 just as an existing 008 install already had it!
        async with up_engine.begin() as db:
            await import_curriculum(db)

        old_run_id = psql(up_db, "SELECT id FROM core.runs LIMIT 1;")
        before = table_counts()

        # 3. Upgrade 008 -> 009 (head) and seed!
        run_alembic("upgrade", "head")
        assert psql(up_db, "SELECT version_num FROM public.alembic_version;") == newest

        async with up_engine.begin() as db:
            await seed(db)

        after = table_counts()

        # Every pre-009 table MUST have the EXACT same row count, apart from the seed
        # adding missing agents/prompts/providers/profiles for the newly added 9th agent (LOOM)!
        seed_tables = {
            "core.agents",
            "core.prompt_versions",
            "core.providers",
            "core.model_profiles",
        }
        for tbl, cnt in before.items():
            if tbl in seed_tables:
                assert after[tbl] >= cnt, f"{tbl} lost rows: {cnt} -> {after[tbl]}"
            else:
                assert after[tbl] == cnt, (
                    f"{tbl} row count changed on 008->009+seed: {cnt} -> {after[tbl]}"
                )

        # 4. Point app DB engine temporarily at up_engine and verify EVERY agent answers 200
        #    with pre-upgrade data intact AND LOOM reads the pre-009 run cleanly!
        import atlas.core.db as core_db

        orig_engine = core_db.engine
        monkeypatch.setattr(core_db, "engine", up_engine)
        token_file()
        try:
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app),
                base_url="http://localhost:8000/api/",
                headers={"Authorization": "Bearer " + (DATA / "token").read_text()},
            ) as c:
                assert (await c.get("agents")).status_code == 200
                assert any(
                    d["name"] == "Upgrade Eval DS"
                    for d in (await c.get("eval/datasets")).json()["items"]
                )
                assert any(
                    s["name"] == "Upgrade Skill"
                    for s in (await c.get("career/skills")).json()["items"]
                )
                assert any(
                    t["title"] == "Upgrade Chief Task"
                    for t in (await c.get("chief/tasks")).json()["items"]
                )
                assert any(
                    i["title"] == "Upgrade Signal Idea"
                    for i in (await c.get("content/ideas")).json()["items"]
                )
                assert any(
                    p["name"] == "Upgrade Foundry Product"
                    for p in (await c.get("build/products")).json()["items"]
                )
                assert any(
                    p["title"] == "Upgrade Prism Paper"
                    for p in (await c.get("research/papers")).json()["items"]
                )
                assert any(
                    d["question"] == "Upgrade Radar Decision?"
                    for d in (await c.get("intel/decisions")).json()["items"]
                )
                # LOOM manifests & pre-009 trace
                m_resp = await c.get("architect/manifests")
                assert m_resp.status_code == 200 and len(m_resp.json()["items"]) == 9
                tr_old = (await c.get(f"architect/traces/{old_run_id}")).json()
                assert tr_old["revision_id"] is None
                assert tr_old["missing"] == ["spans"]
        finally:
            monkeypatch.setattr(core_db, "engine", orig_engine)
    finally:
        await up_engine.dispose()
        psql("postgres", f"DROP DATABASE IF EXISTS {up_db} WITH (FORCE);")
