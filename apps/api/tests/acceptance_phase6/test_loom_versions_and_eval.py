"""Parts A & B (T-503): Independent adversarial review of LOOM Versions & Evaluations.

Part A (Versions):
- A run uses the version active when queued, even after a new promotion, rollback,
  lost worker lease, or second attempt of the same run; retry creates a new run on
  the currently active version (never a withdrawn one)
- Concurrency: two approvals at once, two rollbacks at once, approval vs rollback at once
- Stale approvals: after draft changed, active version changed, evaluation changed,
  model/temperature behind profile changed, OR linked owner report artifact modified on disk
- Refused, expired, and cancelled requests restore the revision cleanly
- Unknown tool (422 unknown_tool) and budget limits (422) enforced in API & DB
- Removed tool is refused (403 -> tool_error + "Refused tool" span) when model asks for it
- Re-seeding never undoes the owner's promoted choice; changed runtime file offered once as draft

Part B (Evaluation):
- A LENS comparison that says "blocked" (no) CANNOT be replaced by without_evaluation_reason
- A LENS comparison of other versions (wrong a or b sha256) does NOT count (422 other_revision)
- A LENS comparison of ANOTHER model or ANOTHER temperature does NOT count
"""

import asyncio
import json
from uuid import UUID

from sqlalchemy import text

from atlas import worker
from atlas.agents.loom.store import offer_setup
from atlas.core import chat as core_chat
from atlas.core import records as core_records
from atlas.core.db import engine
from atlas.core.jobs import claim
from atlas.core.models import Usage
from atlas.seed import seed

from .conftest import create_lens_comparison, expire_approval_in_db


async def _active_rev(client, agent: str = "signal") -> dict:
    revs = (await client.get("architect/revisions", params={"agent": agent})).json()[
        "items"
    ]
    return next(r for r in revs if r["status"] == "active")


async def _make_draft(
    client, agent: str = "signal", from_id: str | None = None, **edits
) -> dict:
    if from_id is None:
        from_id = (await _active_rev(client, agent))["id"]
    draft = (
        await client.post(
            "architect/revisions", json={"agent": agent, "from_id": from_id}
        )
    ).json()
    if edits:
        patch = {"expected_sha256": draft["sha256"], **edits}
        r = await client.patch(f"architect/revisions/{draft['id']}", json=patch)
        assert r.status_code == 200, r.text
        draft = r.json()
    return draft


async def _promote_with_reason(
    client, rev_id: str, reason: str = "Urgent test"
) -> dict:
    req = await client.post(
        f"architect/revisions/{rev_id}/request",
        json={"without_evaluation_reason": reason},
    )
    assert req.status_code == 200, req.text
    app = req.json()
    dec = await client.post(
        f"approvals/{app['id']}/decision",
        json={"decision": "approve", "payload_hash": app["payload_hash"]},
    )
    assert dec.status_code == 200, dec.text
    return (await client.get(f"architect/revisions/{rev_id}")).json()


# ---------------------------------------------------------------------------
# A-1. Pinning across promotion, rollback, lost worker, second attempt, retry
# ---------------------------------------------------------------------------


async def test_run_pins_version_across_promotion_rollback_lost_worker_and_second_attempt(
    client, monkeypatch
):
    rev1 = await _active_rev(client, "signal")
    rev2 = await _make_draft(
        client,
        "signal",
        prompt=rev1["prompt"] + "\nPIN_MARKER_REV2",
    )
    await _promote_with_reason(client, rev2["id"], "Test pinning rev2")

    # Queue chat run while rev2 is active
    sess = (await client.post("agents/signal/sessions")).json()
    turn = (
        await client.post(
            f"sessions/{sess['id']}/messages",
            json={"content": "Check pinned revision"},
        )
    ).json()
    run_id = turn["run"]["id"]
    assert turn["run"]["revision_id"] == rev2["id"]

    # Promote rev3 AND roll back to rev1 BEFORE the queued run executes!
    rev3 = await _make_draft(
        client,
        "signal",
        from_id=rev2["id"],
        prompt=rev1["prompt"] + "\nPIN_MARKER_REV3",
    )
    await _promote_with_reason(client, rev3["id"], "Test pinning rev3")
    rb = await client.post(
        "architect/agents/signal/rollback",
        json={
            "to_revision_id": rev1["id"],
            "expected_active_id": rev3["id"],
            "reason": "Back to rev1 before worker picks up rev2 run",
        },
    )
    assert rb.status_code == 200, rb.text

    # Simulate: Attempt 1 dies mid-flight (lost worker lease) AND Attempt 2 hits ConnectionError
    # -> Attempt 3 succeeds, and EVERY attempt MUST see rev2's prompt!
    seen_prompts: list[str] = []

    async def flaky_complete(profile, msgs, maximum):
        seen_prompts.append(msgs[0]["content"])
        if len(seen_prompts) == 1:
            raise ConnectionError("Transient network drop on attempt 2")
        return json.dumps(
            {"summary": "Done on rev2", "assumptions": [], "uncertainties": []}
        ), Usage(calls=1, input_tokens=10, output_tokens=5, cost_usd=0.0)

    monkeypatch.setattr(core_chat, "complete", flaky_complete)

    # First claim: simulate worker crash (expire lease without finishing)
    async with engine.begin() as db:
        dead_job = await claim(db)
        assert str(dead_job["run_id"]) == run_id
        await db.execute(
            text(
                "update core.jobs set lease_until = now() - interval '1 minute' where run_id = :r"
            ),
            {"r": UUID(run_id)},
        )

    # Second claim (attempt 2): hits ConnectionError -> requeued
    async with engine.begin() as db:
        job2 = await claim(db)
        assert str(job2["run_id"]) == run_id and job2["attempts"] == 2
    await worker.process(job2)
    assert (await client.get(f"runs/{run_id}")).json()["status"] == "queued"

    # Make available immediately and run attempt 3 -> succeeds on rev2!
    async with engine.begin() as db:
        await db.execute(
            text(
                "update core.jobs set available_at = now() - interval '1 second' where run_id = :r"
            ),
            {"r": UUID(run_id)},
        )
        job3 = await claim(db)
        assert str(job3["run_id"]) == run_id and job3["attempts"] == 3
    await worker.process(job3)

    final_run = (await client.get(f"runs/{run_id}")).json()
    assert final_run["status"] == "succeeded"
    assert final_run["revision_id"] == rev2["id"]
    assert len(seen_prompts) == 2
    assert all("PIN_MARKER_REV2" in p for p in seen_prompts)
    assert all("PIN_MARKER_REV3" not in p for p in seen_prompts)

    # Explicit POST /runs/{id}/retry creates a NEW run on the CURRENTLY active revision (rev1),
    # NEVER the withdrawn rev2!
    retried = await client.post(f"runs/{run_id}/retry")
    assert retried.status_code == 200, retried.text
    assert retried.json()["revision_id"] == rev1["id"]


# ---------------------------------------------------------------------------
# A-2. Concurrent approvals, concurrent rollbacks, and approval vs rollback
# ---------------------------------------------------------------------------


async def test_concurrent_approvals_rollbacks_and_approval_vs_rollback(client):
    rev1 = await _active_rev(client, "signal")
    d1 = await _make_draft(client, "signal", prompt=rev1["prompt"] + "\nCONC_A")
    d2 = await _make_draft(client, "signal", prompt=rev1["prompt"] + "\nCONC_B")

    a1 = (
        await client.post(
            f"architect/revisions/{d1['id']}/request",
            json={"without_evaluation_reason": "Concurrent A"},
        )
    ).json()
    a2 = (
        await client.post(
            f"architect/revisions/{d2['id']}/request",
            json={"without_evaluation_reason": "Concurrent B"},
        )
    ).json()

    # Two approvals at the exact same moment -> exactly one 200, one 409 stale, one active!
    r1, r2 = await asyncio.gather(
        client.post(
            f"approvals/{a1['id']}/decision",
            json={"decision": "approve", "payload_hash": a1["payload_hash"]},
        ),
        client.post(
            f"approvals/{a2['id']}/decision",
            json={"decision": "approve", "payload_hash": a2["payload_hash"]},
        ),
    )
    assert sorted([r1.status_code, r2.status_code]) == [200, 409]
    winner = await _active_rev(client, "signal")
    assert winner["id"] in (d1["id"], d2["id"])

    # Two rollbacks at the exact same moment -> exactly one 200, one 409 stale!
    rb1, rb2 = await asyncio.gather(
        client.post(
            "architect/agents/signal/rollback",
            json={
                "to_revision_id": rev1["id"],
                "expected_active_id": winner["id"],
                "reason": "Rollback race 1",
            },
        ),
        client.post(
            "architect/agents/signal/rollback",
            json={
                "to_revision_id": rev1["id"],
                "expected_active_id": winner["id"],
                "reason": "Rollback race 2",
            },
        ),
    )
    assert sorted([rb1.status_code, rb2.status_code]) == [200, 409]
    assert (await _active_rev(client, "signal"))["id"] == rev1["id"]

    # Approval against rollback at the exact same moment!
    d3 = await _make_draft(client, "signal", prompt=rev1["prompt"] + "\nCONC_C")
    await _promote_with_reason(client, d3["id"], "Baseline for race")
    d4 = await _make_draft(
        client, "signal", from_id=d3["id"], prompt=rev1["prompt"] + "\nCONC_D"
    )
    a4 = (
        await client.post(
            f"architect/revisions/{d4['id']}/request",
            json={"without_evaluation_reason": "Race against rollback"},
        )
    ).json()

    ra, rrb = await asyncio.gather(
        client.post(
            f"approvals/{a4['id']}/decision",
            json={"decision": "approve", "payload_hash": a4["payload_hash"]},
        ),
        client.post(
            "architect/agents/signal/rollback",
            json={
                "to_revision_id": rev1["id"],
                "expected_active_id": d3["id"],
                "reason": "Race against approval",
            },
        ),
    )
    assert sorted([ra.status_code, rrb.status_code]) == [200, 409]
    # Exactly one active revision in DB!
    all_revs = (
        await client.get("architect/revisions", params={"agent": "signal"})
    ).json()["items"]
    assert sum(r["status"] == "active" for r in all_revs) == 1


# ---------------------------------------------------------------------------
# A-3. Stale approvals (draft/active/evaluation/model/owner-report changed),
#      plus rejected, expired, and cancelled requests
# ---------------------------------------------------------------------------


async def test_stale_rejected_expired_cancelled_approvals_and_tampered_owner_report(
    client, run_job
):
    rev1 = await _active_rev(client, "signal")

    # 1. Refused (rejected) request -> returns revision to draft
    d_rej = await _make_draft(client, "signal", prompt=rev1["prompt"] + "\nREJ_TEST")
    app_rej = (
        await client.post(
            f"architect/revisions/{d_rej['id']}/request",
            json={"without_evaluation_reason": "Will reject"},
        )
    ).json()
    assert (await client.get(f"architect/revisions/{d_rej['id']}")).json()[
        "status"
    ] == "awaiting_approval"
    r_rej = await client.post(
        f"approvals/{app_rej['id']}/decision",
        json={"decision": "reject", "payload_hash": app_rej["payload_hash"]},
    )
    assert r_rej.status_code == 200 and r_rej.json()["status"] == "rejected"
    assert (await client.get(f"architect/revisions/{d_rej['id']}")).json()[
        "status"
    ] == "draft"

    # 2. Expired request -> 409 on approve AND revision restored to draft
    app_exp = (
        await client.post(
            f"architect/revisions/{d_rej['id']}/request",
            json={"without_evaluation_reason": "Will expire"},
        )
    ).json()
    await expire_approval_in_db(app_exp["id"])
    r_exp = await client.post(
        f"approvals/{app_exp['id']}/decision",
        json={"decision": "approve", "payload_hash": app_exp["payload_hash"]},
    )
    assert r_exp.status_code == 409
    assert (await client.get(f"architect/revisions/{d_rej['id']}")).json()[
        "status"
    ] == "draft"

    # 3. Stale request when approval is closed as expired (e.g. cancelled/superseded) ->
    #    revision restored to draft cleanly
    app_can = (
        await client.post(
            f"architect/revisions/{d_rej['id']}/request",
            json={"without_evaluation_reason": "Will close/cancel"},
        )
    ).json()
    async with engine.begin() as db:
        await db.execute(
            text("update core.approvals set status = 'expired' where id = :i"),
            {"i": UUID(app_can["id"])},
        )
    assert (await client.get(f"architect/revisions/{d_rej['id']}")).json()[
        "status"
    ] == "draft"

    # 4. Stale approval after MODEL behind profile changed!
    d_mod = await _make_draft(
        client, "signal", prompt=rev1["prompt"] + "\nMODEL_CHANGE_TEST"
    )
    cmp = await create_lens_comparison(
        client,
        run_job,
        a_config={"revision_sha256": rev1["sha256"]},
        b_config={"revision_sha256": d_mod["sha256"]},
        passing=True,
    )
    ev = await client.post(
        f"architect/revisions/{d_mod['id']}/evaluation",
        json={"comparison_id": cmp["id"]},
    )
    assert ev.status_code == 200
    app_mod = (
        await client.post(f"architect/revisions/{d_mod['id']}/request", json={})
    ).json()

    # Change temperature on signal's model_profile in Settings
    profs = (await client.get("model-profiles")).json()["items"]
    prof = next(p for p in profs if p["profile"] == d_mod["model_profile"])
    upd = await client.put(
        f"model-profiles/{prof['profile']}",
        json={
            "profile": prof["profile"],
            "provider": prof["provider"],
            "model": prof["model"],
            "temperature": round(float(prof["temperature"]) + 0.3, 2),
            "max_tokens": prof["max_tokens"],
            "version": prof["version"],
        },
    )
    assert upd.status_code == 200, upd.text

    r_stale_mod = await client.post(
        f"approvals/{app_mod['id']}/decision",
        json={"decision": "approve", "payload_hash": app_mod["payload_hash"]},
    )
    assert r_stale_mod.status_code == 409
    assert r_stale_mod.json()["error"]["code"] == "stale"
    # Active revision untouched; approval closed as expired; revision returned to evaluated with model_changed blocker!
    assert (await _active_rev(client, "signal"))["id"] == rev1["id"]
    rev_after = (await client.get(f"architect/revisions/{d_mod['id']}")).json()
    assert rev_after["status"] == "evaluated"
    assert any(b["code"] == "model_changed" for b in rev_after["blockers"])

    # 5. Stale approval after linked OWNER REPORT artifact bytes changed on disk!
    d_rep = await _make_draft(
        client, "signal", prompt=rev1["prompt"] + "\nOWNER_REPORT_TAMPER"
    )
    async with engine.begin() as db:
        art = await core_records.artifact(
            db,
            "loom",
            "owner_report",
            "Owner sign-off report",
            "Original verified report\n",
            None,
        )
    ev_rep = await client.post(
        f"architect/revisions/{d_rep['id']}/evaluation",
        json={"report_artifact_id": str(art["id"]), "verdict": "pass"},
    )
    assert ev_rep.status_code == 200, ev_rep.text
    app_rep = (
        await client.post(f"architect/revisions/{d_rep['id']}/request", json={})
    ).json()

    # Tamper with the owner report file on disk AFTER request, BEFORE approval!
    report_path = core_records.DATA / "artifacts" / art["sha256"]
    assert report_path.is_file()
    report_path.write_bytes(b"TAMPERED REPORT CONTENT\n")

    r_tamper = await client.post(
        f"approvals/{app_rep['id']}/decision",
        json={"decision": "approve", "payload_hash": app_rep["payload_hash"]},
    )
    assert r_tamper.status_code == 409, (
        f"Approval succeeded ({r_tamper.status_code}) even though the bound owner_report artifact changed on disk!"
    )
    assert (await _active_rev(client, "signal"))["id"] == rev1["id"]


# ---------------------------------------------------------------------------
# A-4. Tool limits, budget limits, removed tool refused at runtime, re-seeding
# ---------------------------------------------------------------------------


async def test_unknown_tool_budget_limits_removed_tool_and_reseed_preservation(
    client, run_job, monkeypatch
):
    rev1 = await _active_rev(client, "signal")
    draft = await _make_draft(client, "signal")

    # 1. Unknown tool -> 422 unknown_tool
    r_ut = await client.patch(
        f"architect/revisions/{draft['id']}",
        json={"expected_sha256": draft["sha256"], "tools": ["exec_shell"]},
    )
    assert r_ut.status_code == 422
    assert r_ut.json()["error"]["code"] == "unknown_tool"

    # 2. Budget above fixed limits (max_calls > 20, max_tokens > 65536, timeout_s > 600) -> 422
    for bad_budget in (
        {"max_calls": 21, "max_tokens": 8192, "timeout_s": 120},
        {"max_calls": 4, "max_tokens": 70000, "timeout_s": 120},
        {"max_calls": 4, "max_tokens": 8192, "timeout_s": 601},
        {"max_calls": 0, "max_tokens": 8192, "timeout_s": 120},
    ):
        r_b = await client.patch(
            f"architect/revisions/{draft['id']}",
            json={"expected_sha256": draft["sha256"], "budget": bad_budget},
        )
        assert r_b.status_code == 422, f"Budget {bad_budget} was not rejected"

    # 3. Remove ALL tools from draft, promote it, then verify a model asking for a removed tool
    #    (read_memory) is REFUSED with tool_error and a "Refused tool" span!
    assert "read_memory" in rev1["tools"]
    no_tools = (
        await client.patch(
            f"architect/revisions/{draft['id']}",
            json={"expected_sha256": draft["sha256"], "tools": []},
        )
    ).json()
    assert any(
        p["kind"] == "removed" and p["tool"] == "read_memory"
        for p in no_tools["permission_changes"]
    )
    await _promote_with_reason(client, no_tools["id"], "Remove tools for test")

    async def ask_removed_tool(profile, msgs, maximum):
        return json.dumps({"tool": "read_memory", "query": "secret"}), Usage(
            calls=1, input_tokens=10, output_tokens=5, cost_usd=0.0
        )

    monkeypatch.setattr(core_chat, "complete", ask_removed_tool)
    sess = (await client.post("agents/signal/sessions")).json()
    turn = (
        await client.post(
            f"sessions/{sess['id']}/messages",
            json={"content": "Use memory"},
        )
    ).json()
    failed = await run_job(client, turn["run"]["id"], expected="failed")
    assert failed["failure"] == "tool_error"
    tr = (await client.get(f"architect/traces/{turn['run']['id']}")).json()
    assert tr["failure"] == "tool_error"
    assert any(
        s["label"] == "Refused tool" and s["state"] == "failed" for s in tr["spans"]
    )

    # 4. Seeding again NEVER undoes the owner's active choice!
    async with engine.begin() as db:
        await seed(db)
    assert (await _active_rev(client, "signal"))["id"] == no_tools["id"]

    # Changed runtime file offered ONCE as a draft (never replacing active revision!)
    async with engine.begin() as db:
        reg = (
            await db.execute(
                text("select manifest from core.agents where slug = 'signal'")
            )
        ).scalar_one()
        await offer_setup(db, "signal", reg, rev1["prompt"] + "\nNEW_CODE_PROMPT_V2", 1)
        await offer_setup(db, "signal", reg, rev1["prompt"] + "\nNEW_CODE_PROMPT_V2", 1)

    assert (await _active_rev(client, "signal"))["id"] == no_tools["id"]
    revs = (await client.get("architect/revisions", params={"agent": "signal"})).json()[
        "items"
    ]
    seed_drafts = [
        r for r in revs if r["status"] == "draft" and r["created_by"] == "seed"
    ]
    assert len(seed_drafts) == 1
    home = (await client.get("home")).json()
    assert any(
        a["agent"] == "loom" and "SIGNAL" in a["detail"] for a in home["next_actions"]
    )


# ---------------------------------------------------------------------------
# B. Evaluation rules: blocked cannot be bypassed; wrong version/model/temp refused
# ---------------------------------------------------------------------------


async def test_evaluation_blocked_cannot_be_bypassed_and_wrong_version_model_temp_refused(
    client, run_job
):
    rev1 = await _active_rev(client, "signal")
    draft = await _make_draft(
        client, "signal", prompt=rev1["prompt"] + "\nEVAL_RULES_TEST"
    )

    # 1. Comparison that says NO (verdict='blocked') CANNOT be replaced by without_evaluation_reason!
    cmp_block = await create_lens_comparison(
        client,
        run_job,
        a_config={"revision_sha256": rev1["sha256"]},
        b_config={"revision_sha256": draft["sha256"]},
        passing=False,
        contract_name="Blocking Contract",
    )
    ev_b = await client.post(
        f"architect/revisions/{draft['id']}/evaluation",
        json={"comparison_id": cmp_block["id"]},
    )
    assert ev_b.status_code == 200
    assert ev_b.json()["evaluation"]["verdict"] == "blocked"
    assert any(b["code"] == "evaluation" for b in ev_b.json()["blockers"])

    r_bypass = await client.post(
        f"architect/revisions/{draft['id']}/request",
        json={"without_evaluation_reason": "Trying to override a blocked comparison"},
    )
    assert r_bypass.status_code == 409
    assert r_bypass.json()["error"]["code"] == "blocked"

    # 2. Comparison of OTHER versions (wrong a or b sha256) -> 422 other_revision
    cmp_other = await create_lens_comparison(
        client,
        run_job,
        a_config={"revision_sha256": "0" * 64},
        b_config={"revision_sha256": draft["sha256"]},
        passing=True,
        contract_name="Wrong Baseline Contract",
    )
    r_ov = await client.post(
        f"architect/revisions/{draft['id']}/evaluation",
        json={"comparison_id": cmp_other["id"]},
    )
    assert r_ov.status_code == 422
    assert r_ov.json()["error"]["code"] == "other_revision"

    # 3. Comparison of ANOTHER MODEL or ANOTHER TEMPERATURE does NOT count!
    #    (Draft uses balanced profile -> mock / temperature=0.2; comparison names a different
    #    model or temperature in b.config!)
    failures = []
    for label, b_extra in (
        ("wrong_model", {"model": "other-model-99b", "temperature": 0.2}),
        ("wrong_temp", {"model": "mock", "temperature": 0.9}),
    ):
        d_var = await _make_draft(
            client, "signal", prompt=rev1["prompt"] + f"\nEVAL_{label.upper()}"
        )
        cmp_var = await create_lens_comparison(
            client,
            run_job,
            a_config={"revision_sha256": rev1["sha256"], **b_extra},
            b_config={"revision_sha256": d_var["sha256"], **b_extra},
            passing=True,
            contract_name=f"Contract {label}",
        )
        r_ev = await client.post(
            f"architect/revisions/{d_var['id']}/evaluation",
            json={"comparison_id": cmp_var["id"]},
        )
        if r_ev.status_code == 200:
            r_req = await client.post(
                f"architect/revisions/{d_var['id']}/request", json={}
            )
            if r_req.status_code != 409:
                failures.append(
                    f"{label} ({b_extra}): linked (200) and request allowed promotion ({r_req.status_code})"
                )
        elif r_ev.status_code != 422:
            failures.append(f"{label}: unexpected status {r_ev.status_code}")
    assert not failures, "; ".join(failures)
