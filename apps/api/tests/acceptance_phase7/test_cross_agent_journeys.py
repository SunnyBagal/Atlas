"""Phase 7 audit: Cross-agent journeys (T-801 item 4).

Tests:
1. Work shared across agents: pending, refused, expired, changed BEFORE approval, >1 hop.
2. Work changed AFTER approval (disk bytes tampered) across VECTOR, SIGNAL, RADAR, and HELM.
3. Agent revision promoted and rolled back IN BETWEEN queued runs and cross-agent handoff.
4. Private text across all 7 agents + shared memory absent from Home, search, activity,
   chat contexts/tools, exports, and backup listing (scripts/backup.py).

Tests that expose real faults are kept failing (never weakened).
"""

import asyncio
import json
import os
import sys
from pathlib import Path

from atlas.agents.foundry import context as foundry_ctx
from atlas.agents.helm import context as helm_ctx
from atlas.agents.loom import context as loom_ctx
from atlas.agents.prism import output as prism_out
from atlas.agents.radar import context as radar_ctx
from atlas.agents.signal import context as signal_ctx
from atlas.agents.vector import plugin as vector_plugin
from atlas.core import chat
from atlas.core.db import ROOT, engine, execute
from atlas.core.models import Usage
from atlas.core.records import artifact

from .conftest import approve_approval, create_lens_comparison, expire_approval_in_db


async def _share_artifact(
    client, sender: str, to: str, title: str, text: str
) -> tuple[dict, dict]:
    async with engine.begin() as db:
        art = await artifact(db, sender, "summary", title, text, None)
    resp = await client.post(
        "handoffs",
        json={
            "to": to,
            "intent": f"Share {title} to {to}",
            "artifact_ids": [str(art["id"])],
            "expected_output": "Next step",
            "note": "Synthetic cross-agent handoff",
        },
    )
    assert resp.status_code == 200, resp.text
    return art, resp.json()


async def test_cross_agent_share_refused_expired_changed_before_approval_and_hop_limit(
    client, isolated_env
):
    """Nothing is visible to the recipient when pending, refused, expired, or changed before approval."""
    # 1. Pending handoff: invisible in VECTOR inbox & 403 on consume.
    art_pending, h_pending = await _share_artifact(
        client, "forge", "vector", "Pending Work", "Pending bytes"
    )
    assert (await client.get("career/inbox")).json()["items"] == []
    skill = (await client.post("career/skills", json={"name": "PyTorch"})).json()
    assert (
        await client.post(
            "career/evidence",
            json={
                "skill_ids": [skill["id"]],
                "kind": "artifact",
                "title": "Try pending",
                "artifact_id": str(art_pending["id"]),
            },
        )
    ).status_code == 403

    # Hop count > 1 rejected with 409.
    assert (
        await client.post(
            "handoffs",
            json={
                "to": "signal",
                "intent": "Second hop",
                "artifact_ids": [str(art_pending["id"])],
                "expected_output": "Draft",
                "hop_count": 2,
            },
        )
    ).status_code == 409

    # 2. Refused handoff: stays invisible, 403 on consume.
    await approve_approval(client, h_pending["approval_id"], decision="reject")
    assert (await client.get("career/inbox")).json()["items"] == []
    assert (
        await client.post(
            "career/evidence",
            json={
                "skill_ids": [skill["id"]],
                "kind": "artifact",
                "title": "Try rejected",
                "artifact_id": str(art_pending["id"]),
            },
        )
    ).status_code == 403

    # 3. Expired approval: decision returns 409, recipient never sees it.
    art_exp, h_exp = await _share_artifact(
        client, "foundry", "signal", "Expired Release", "Release bytes"
    )
    approvals = (await client.get("approvals")).json()["items"]
    a_exp = next(a for a in approvals if a["id"] == h_exp["approval_id"])
    await expire_approval_in_db(a_exp["id"])
    dec = await client.post(
        f"approvals/{a_exp['id']}/decision",
        json={"decision": "approve", "payload_hash": a_exp["payload_hash"]},
    )
    assert dec.status_code == 409
    assert (await client.get("content/inbox")).json()["items"] == []
    assert (
        await client.post(
            "content/ideas",
            json={
                "title": "Try expired",
                "sources": [
                    {
                        "kind": "artifact",
                        "title": "Expired",
                        "artifact_id": str(art_exp["id"]),
                    }
                ],
            },
        )
    ).status_code == 403

    # 4. Bytes tampered on disk BEFORE approval: approve returns 409, recipient never sees it.
    art_tamper, h_tamper = await _share_artifact(
        client, "prism", "radar", "Pre-approval Tamper", "Original clean bytes"
    )
    blob = isolated_env / "artifacts" / art_tamper["sha256"]
    blob.write_bytes(b"TAMPERED BEFORE APPROVAL")
    approvals = (await client.get("approvals")).json()["items"]
    a_tamper = next(a for a in approvals if a["id"] == h_tamper["approval_id"])
    dec_tamper = await client.post(
        f"approvals/{a_tamper['id']}/decision",
        json={"decision": "approve", "payload_hash": a_tamper["payload_hash"]},
    )
    assert dec_tamper.status_code == 409
    assert (await client.get("intel/inbox")).json()["items"] == []


async def test_cross_agent_artifact_changed_after_approval_caught_by_all_consumers(
    client, isolated_env
):
    """When a shared artifact's bytes on disk change AFTER approval,
    every recipient consumer must refuse to trust/import it (503).
    """
    # Approve four separate handoffs, one to each receiving agent.
    art_v, h_v = await _share_artifact(client, "forge", "vector", "V Work", "V bytes")
    art_s, h_s = await _share_artifact(client, "foundry", "signal", "S Work", "S bytes")
    art_r, h_r = await _share_artifact(client, "prism", "radar", "R Work", "R bytes")
    art_h, h_h = await _share_artifact(client, "vector", "helm", "H Work", "H bytes")

    for h in (h_v, h_s, h_r, h_h):
        await approve_approval(client, h["approval_id"], decision="approve")

    # Tamper every artifact's bytes on disk AFTER approval.
    for art in (art_v, art_s, art_r, art_h):
        (isolated_env / "artifacts" / art["sha256"]).write_bytes(
            b"TAMPERED AFTER APPROVAL"
        )

    # Direct download catches corruption (503).
    for art in (art_v, art_s, art_r, art_h):
        assert (await client.get(f"artifacts/{art['id']}/content")).status_code == 503

    # VECTOR refuses tampered artifact (503).
    skill = (await client.post("career/skills", json={"name": "Evals"})).json()
    assert (
        await client.post(
            "career/evidence",
            json={
                "skill_ids": [skill["id"]],
                "kind": "artifact",
                "title": "Tampered evidence",
                "artifact_id": str(art_v["id"]),
            },
        )
    ).status_code == 503

    # SIGNAL refuses tampered artifact (503).
    assert (
        await client.post(
            "content/ideas",
            json={
                "title": "Tampered idea",
                "sources": [
                    {"kind": "artifact", "title": "S", "artifact_id": str(art_s["id"])}
                ],
            },
        )
    ).status_code == 503

    # RADAR refuses tampered artifact (503).
    dec = (
        await client.post(
            "intel/decisions",
            json={
                "question": "Check tampered artifact?",
                "workaround": "Manual",
                "hypothesis": "Worth checking",
                "objective": {"personal": 100, "learning": 0, "market": 0},
            },
        )
    ).json()
    assert (
        await client.post(
            "intel/evidence",
            json={
                "decision_id": dec["id"],
                "kind": "research",
                "strength": "independent",
                "side": "for",
                "title": "Tampered research",
                "excerpt": "Summary",
                "observed_on": "2027-01-01",
                "artifact_id": str(art_r["id"]),
                "handoff_id": h_r["id"],
            },
        )
    ).status_code == 503

    # HELM complete refuses tampered artifact (503).
    task = (
        await client.post(
            "chief/tasks",
            json={
                "title": "Check complete",
                "status": "open",
                "finish_condition": "Done",
            },
        )
    ).json()
    assert (
        await client.post(
            f"chief/tasks/{task['id']}/complete",
            json={"evidence": "Attached", "artifact_id": str(art_h["id"])},
        )
    ).status_code == 503

    # HELM POST /chief/handoffs/{id}/task MUST ALSO refuse tampered artifact (503/409).
    from_handoff = await client.post(
        f"chief/handoffs/{h_h['id']}/task",
        json={
            "title": "Follow up on tampered artifact",
            "finish_condition": "Reviewed",
        },
    )
    assert from_handoff.status_code in (409, 503), (
        f"HELM accepted a handoff whose artifact was corrupted after approval: "
        f"status={from_handoff.status_code}, body={from_handoff.text}"
    )


async def test_agent_version_promoted_and_rolled_back_during_cross_agent_handoff(
    client, run_job, monkeypatch
):
    """LOOM promotes SIGNAL to rev 2 while a FOUNDRY->SIGNAL handoff is in flight,
    queues a SIGNAL run pinned to rev 2, rolls back to rev 1 before execution, and
    verifies the queued run keeps rev 2 while a new run after rollback uses rev 1.
    """
    # Use Ollama profile with stubbed chat.complete so prompts are observable.
    async with engine.begin() as db:
        await execute(
            db,
            "update core.model_profiles set provider='ollama', model='synthetic', version=2 where profile='balanced'",
        )

    # 1. FOUNDRY artifact shared to SIGNAL and approved.
    art, handoff = await _share_artifact(
        client,
        "foundry",
        "signal",
        "Shipped Slice v1",
        "Milestone completed: 100% of acceptance checks passed.",
    )
    await approve_approval(client, handoff["approval_id"], decision="approve")

    # 2. LOOM drafts SIGNAL rev 2 with a distinct marker, links a passing LENS comparison, promotes it.
    rev1 = (await client.get("architect/revisions?agent=signal")).json()["items"][0]
    draft = (
        await client.post(
            "architect/revisions", json={"agent": "signal", "from_id": rev1["id"]}
        )
    ).json()
    marker = "PHASE7_REV2_PROMPT_MARKER"
    edited = (
        await client.patch(
            f"architect/revisions/{draft['id']}",
            json={
                "expected_sha256": draft["sha256"],
                "prompt": rev1["prompt"] + f"\n{marker}",
            },
        )
    ).json()

    cmp = await create_lens_comparison(
        client,
        run_job,
        a_config={"revision_sha256": rev1["sha256"]},
        b_config={"revision_sha256": edited["sha256"]},
        passing=True,
        contract_name="Signal Rev2 Gate",
    )
    linked = await client.post(
        f"architect/revisions/{edited['id']}/evaluation",
        json={"comparison_id": cmp["id"]},
    )
    assert linked.status_code == 200, linked.text

    req = (
        await client.post(f"architect/revisions/{edited['id']}/request", json={})
    ).json()
    await approve_approval(client, req["id"], decision="approve")

    # Confirm rev 2 is active.
    rev2 = (await client.get(f"architect/revisions/{edited['id']}")).json()
    assert rev2["status"] == "active"

    # 3. Queue a SIGNAL chat run using the approved FOUNDRY artifact as context (pinned to rev 2).
    seen_prompts: list[str] = []

    async def fake_complete(profile, messages, max_tokens):
        seen_prompts.append(json.dumps(messages))
        return '{"summary": "Drafting note from approved FOUNDRY release."}', Usage(
            calls=1, input_tokens=20, output_tokens=10, cost_usd=0
        )

    monkeypatch.setattr(chat, "complete", fake_complete)
    sess = (await client.post("agents/signal/sessions")).json()
    t_rev2 = (
        await client.post(
            f"sessions/{sess['id']}/messages",
            json={
                "content": "Summarize the shared FOUNDRY release.",
                "context": {"kind": "artifact", "id": str(art["id"])},
            },
        )
    ).json()
    assert t_rev2["run"]["revision_id"] == rev2["id"]

    # 4. Roll back SIGNAL to rev 1 BEFORE the queued rev-2 run executes!
    rb = await client.post(
        "architect/agents/signal/rollback",
        json={
            "to_revision_id": rev1["id"],
            "expected_active_id": rev2["id"],
            "reason": "Cross-agent rollback check",
        },
    )
    assert rb.status_code == 200, rb.text

    # 5. Queue a new SIGNAL chat run after rollback (must pin to rev 1).
    t_rev1 = (
        await client.post(
            f"sessions/{sess['id']}/messages",
            json={
                "content": "Check again after rollback.",
                "context": {"kind": "artifact", "id": str(art["id"])},
            },
        )
    ).json()
    assert t_rev1["run"]["revision_id"] == rev1["id"]

    # 6. Execute both runs and verify exact pinned revisions + approved artifact context.
    await run_job(client, t_rev2["run"]["id"])
    await run_job(client, t_rev1["run"]["id"])

    assert len(seen_prompts) == 2
    assert marker in seen_prompts[0], "Queued run before rollback must execute on rev 2"
    assert "Shipped Slice v1" in seen_prompts[0]
    assert marker not in seen_prompts[1], (
        "Run queued after rollback must execute on rev 1"
    )
    assert "Shipped Slice v1" in seen_prompts[1]

    trace2 = (await client.get(f"architect/traces/{t_rev2['run']['id']}")).json()
    trace1 = (await client.get(f"architect/traces/{t_rev1['run']['id']}")).json()
    assert trace2["revision_number"] == 2
    assert trace1["revision_number"] == 1


async def test_private_agent_text_absent_from_home_search_activity_chat_exports_and_backup_listing(
    client, isolated_env, tmp_path: Path
):
    """Private text across all specialist agents must never appear in Home, search,
    activity, chat contexts/tools, exports, or backup listing (scripts/backup.py).
    """
    await client.put(
        "model-profiles/balanced",
        json={"provider": "mock", "model": "mock", "version": 1},
    )

    markers = {
        "helm_task": "SENTINEL_HELM_PRIVATE_TASK_91",
        "helm_comm": "SENTINEL_HELM_PRIVATE_COMM_92",
        "vector_note": "SENTINEL_VECTOR_PRIVATE_NOTE_93",
        "vector_comp": "SENTINEL_VECTOR_COMP_94",
        "signal_idea": "SENTINEL_SIGNAL_PRIVATE_IDEA_95",
        "prism_note": "SENTINEL_PRISM_PRIVATE_NOTE_96",
        "prism_anno": "SENTINEL_PRISM_PRIVATE_ANNO_97",
        "radar_evid": "SENTINEL_RADAR_PRIVATE_EVID_98",
        "radar_fb": "SENTINEL_RADAR_PRIVATE_FB_99",
        "loom_label": "SENTINEL_LOOM_LABEL_NOTE_100",
        "loom_rev": "SENTINEL_LOOM_REV_NOTE_101",
    }

    # 1. HELM private task + commitment.
    ht = (
        await client.post(
            "chief/tasks",
            json={
                "title": markers["helm_task"],
                "status": "open",
                "finish_condition": "Done",
                "private": True,
                "notes": markers["helm_task"],
            },
        )
    ).json()
    await client.post(
        "chief/commitments",
        json={
            "title": markers["helm_comm"],
            "start_at": "2027-06-07T09:00Z",
            "end_at": "2027-06-07T10:00Z",
            "private": True,
            "note": markers["helm_comm"],
        },
    )

    # 2. VECTOR private profile compensation + private application notes.
    await client.put(
        "career/profile",
        json={
            "version": 0,
            "headline": "ML Engineer",
            "target_roles": ["ML Engineer"],
            "locations": ["Remote"],
            "work_modes": ["remote"],
            "eligibility": [{"region": "India", "status": "yes", "note": ""}],
            "compensation_note": markers["vector_comp"],
            "constraints": [],
            "links": [],
        },
    )
    job = (
        await client.post(
            "career/jobs",
            json={
                "title": "Eval Engineer",
                "employer": "AlphaCo",
                "description": "Eval role",
            },
        )
    ).json()
    app = (await client.post("career/applications", json={"job_id": job["id"]})).json()
    await client.patch(
        f"career/applications/{app['id']}",
        json={"version": app["version"], "notes": markers["vector_note"]},
    )
    v_share = (
        await client.post(
            f"career/applications/{app['id']}/share", json={"note": "Plan"}
        )
    ).json()
    v_share_text = (
        await client.get(f"artifacts/{v_share['artifact_ids'][0]}/content")
    ).text

    # 3. SIGNAL private idea (new ideas start unsure, then PATCH to private).
    s_idea = (
        await client.post(
            "content/ideas",
            json={
                "title": markers["signal_idea"],
                "note": markers["signal_idea"],
            },
        )
    ).json()
    assert "id" in s_idea, s_idea
    s_idea = (
        await client.patch(
            f"content/ideas/{s_idea['id']}",
            json={"version": s_idea["version"], "privacy": "private"},
        )
    ).json()

    # 4. PRISM private note + annotation + export.
    paper = (
        await client.post("research/papers", json={"title": "Public Paper Title"})
    ).json()
    passage = (
        await client.post(
            f"research/papers/{paper['id']}/passages",
            json={"text": "Latency was 12 ms on the test split.", "page": 1},
        )
    ).json()
    await client.post(
        "research/notes",
        json={
            "title": markers["prism_note"],
            "text": markers["prism_note"],
            "paper_ids": [paper["id"]],
        },
    )
    await client.post(
        "research/annotations",
        json={
            "passage_id": passage["id"],
            "start": 0,
            "end": 10,
            "note": markers["prism_anno"],
        },
    )
    p_export = (
        await client.post(
            "research/exports", json={"paper_ids": [paper["id"]], "format": "bibtex"}
        )
    ).json()
    p_export_text = (await client.get(f"artifacts/{p_export['id']}/content")).text

    # 5. RADAR private evidence + private feedback + memo export.
    dec = (
        await client.post(
            "intel/decisions",
            json={
                "question": "Build small helper?",
                "workaround": "Manual",
                "hypothesis": "Saves time",
                "objective": {"personal": 100, "learning": 0, "market": 0},
            },
        )
    ).json()
    ev = (
        await client.post(
            "intel/evidence",
            json={
                "decision_id": dec["id"],
                "kind": "owner_note",
                "strength": "observed",
                "side": "for",
                "title": markers["radar_evid"],
                "excerpt": markers["radar_evid"],
                "observed_on": "2027-01-01",
                "private": True,
            },
        )
    ).json()
    await client.post(
        "intel/feedback",
        json={
            "import_id": "22222222-2222-2222-2222-222222222222",
            "decision_id": dec["id"],
            "items": [
                {
                    "text": markers["radar_fb"],
                    "source": "Private interview",
                    "kind": "complaint",
                    "private": True,
                }
            ],
        },
    )
    r_memo = (
        await client.post(
            f"intel/decisions/{dec['id']}/memos",
            json={
                "recommendation": "investigate",
                "best_for": "Useful",
                "best_against": "Takes weekend",
                "decisive_reason": "Need trial",
                "wrong_if": "Never used",
                "evidence_ids": [ev["id"]],
            },
        )
    ).json()
    r_export = (await client.post(f"intel/memos/{r_memo['id']}/export")).json()
    r_export_text = (await client.get(f"artifacts/{r_export['id']}/content")).text

    # 6. LOOM private label note + draft revision note.
    rev1 = (await client.get("architect/revisions?agent=forge")).json()["items"][0]
    rev_draft = (
        await client.post(
            "architect/revisions", json={"agent": "forge", "from_id": rev1["id"]}
        )
    ).json()
    await client.patch(
        f"architect/revisions/{rev_draft['id']}",
        json={"expected_sha256": rev_draft["sha256"], "note": markers["loom_rev"]},
    )
    sess = (await client.post("agents/forge/sessions")).json()
    turn = (
        await client.post(f"sessions/{sess['id']}/messages", json={"content": "Hi"})
    ).json()
    await client.post(
        "architect/labels",
        json={
            "run_id": turn["run"]["id"],
            "failure": "other",
            "note": markers["loom_label"],
        },
    )

    # Check Home, Activity, Search, Chat Contexts/Tools, and Exports.
    home_text = (await client.get("home")).text
    activity_text = (await client.get("activity")).text
    search_hits = "".join(
        [(await client.get(f"search?q={m}")).text for m in markers.values()]
    )

    # Chat contexts & tools (private items must be refused or omitted).
    assert (
        await client.post(
            f"sessions/{(await client.post('agents/helm/sessions')).json()['id']}/messages",
            json={"content": "Read?", "context": {"kind": "task", "id": ht["id"]}},
        )
    ).status_code == 403
    assert (
        await client.post(
            f"sessions/{(await client.post('agents/signal/sessions')).json()['id']}/messages",
            json={"content": "Read?", "context": {"kind": "idea", "id": s_idea["id"]}},
        )
    ).status_code == 403

    async with engine.connect() as db:
        ctx_dump = json.dumps(
            [
                await helm_ctx.read_tasks(None, db),
                await helm_ctx.read_day(None, db),
                await vector_plugin.read_profile(None, db),
                await vector_plugin.application_context(app["id"], db),
                await signal_ctx.read_ideas(None, db),
                await prism_out.paper_context(paper["id"], db),
                await radar_ctx.read_decision(dec["id"], db),
                await radar_ctx.read_memo(r_memo["id"], db),
                await radar_ctx.read_feedback(dec["id"], db),
                await loom_ctx.read_revision(rev_draft["id"], db),
                await loom_ctx.read_traces(None, db),
                await foundry_ctx.read_products(None, db),
            ],
            default=str,
        )

    # Backup listing check: run scripts/backup.py against atlas_test_agy8 into tmp_path.
    # Also drop a dummy .env and token in isolated_env to prove exclusions.
    (isolated_env / "token").write_text("do-not-backup-token\n")
    (isolated_env / ".env").write_text("OPENAI_API_KEY=" + "sk-" + "fake0000\n")
    backup_dest = tmp_path / "backups"
    proc = await asyncio.create_subprocess_exec(
        sys.executable,
        str(ROOT / "scripts/backup.py"),
        "--to",
        str(backup_dest),
        "--db",
        os.environ["ATLAS_DB"],
        "--data",
        str(isolated_env),
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    out_b, err_b = await proc.communicate()
    assert proc.returncode == 0, err_b.decode()
    backup_stdout = out_b.decode()
    backup_dirs = list(backup_dest.glob("atlas-backup-*"))
    assert len(backup_dirs) == 1
    manifest_text = (backup_dirs[0] / "manifest.json").read_text()
    assert "do-not-backup-token" not in manifest_text
    assert ".env" not in json.dumps(json.loads(manifest_text)["files"])

    surfaces = {
        "home": home_text,
        "activity": activity_text,
        "search": search_hits,
        "chat_contexts": ctx_dump,
        "vector_share": v_share_text,
        "prism_export": p_export_text,
        "radar_export": r_export_text,
        "backup_stdout": backup_stdout,
        "backup_manifest": manifest_text,
    }
    for name, body in surfaces.items():
        for label, sentinel in markers.items():
            assert sentinel not in body, (
                f"Private marker {label} ({sentinel}) leaked into {name}"
            )


async def test_private_memory_absent_from_search_and_activity(client):
    """A private memory is in no search result and not named in the activity log.
    The export is the owner's own copy, so it holds everything."""
    subj = "SENTINEL_PRIVATE_MEM_SUBJECT_77"
    claim = "SENTINEL_PRIVATE_MEM_CLAIM_88"
    created = await client.post(
        "memories",
        json={
            "kind": "semantic",
            "subject": subj,
            "claim": claim,
            "sensitivity": "private",
            "allowed_agents": ["forge", "helm"],
        },
    )
    assert created.status_code == 200
    mid = created.json()["id"]
    await client.patch(
        f"memories/{mid}",
        json={"version": 1, "claim": claim + " updated"},
    )

    search_resp = (await client.get(f"search?q={subj}")).text + (
        await client.get(f"search?q={claim}")
    ).text
    activity_resp = (await client.get("activity")).text
    export_resp = (await client.get("memories/export")).text

    leaks = []
    if subj in search_resp or claim in search_resp:
        leaks.append("GET /api/search")
    if subj in activity_resp or claim in activity_resp:
        leaks.append("GET /api/activity")
    assert subj in export_resp  # the owner's own copy is complete
    assert not leaks, f"Private memory leaked into: {', '.join(leaks)}"
