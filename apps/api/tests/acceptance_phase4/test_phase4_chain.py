"""Part C (T-307): Full Phase 4 cross-agent chain (FOUNDRY -> SIGNAL).

Runs the entire chain TWICE on the same database without resetting between runs,
plus negative approval paths (reject, expiry, and changed artifact after request),
and verifies the shared text is useful to a writer while excluding private fields.
"""

import subprocess
from datetime import date
from pathlib import Path

from atlas.agents.signal import writing
from atlas.core import records
from atlas.core.db import engine, execute


def _init_synth_repo(path: Path) -> str:
    path.mkdir(parents=True, exist_ok=True)
    env = {
        "PATH": "/usr/bin:/bin",
        "HOME": str(path.parent),
        "GIT_CONFIG_NOSYSTEM": "1",
        "GIT_CONFIG_GLOBAL": "/dev/null",
        "GIT_AUTHOR_NAME": "QA Synthetic",
        "GIT_AUTHOR_EMAIL": "qa@example.invalid",
        "GIT_COMMITTER_NAME": "QA Synthetic",
        "GIT_COMMITTER_EMAIL": "qa@example.invalid",
    }
    subprocess.run(
        ["/usr/bin/git", "init", "-b", "main"],
        cwd=path,
        env=env,
        check=True,
        capture_output=True,
    )
    (path / "src").mkdir()
    (path / "src" / "worker.py").write_text("def run():\n    return 12\n")
    subprocess.run(
        ["/usr/bin/git", "add", "-A"],
        cwd=path,
        env=env,
        check=True,
        capture_output=True,
    )
    subprocess.run(
        ["/usr/bin/git", "commit", "-m", "init"],
        cwd=path,
        env=env,
        check=True,
        capture_output=True,
    )
    return subprocess.run(
        ["/usr/bin/git", "rev-parse", "HEAD"],
        cwd=path,
        env=env,
        check=True,
        capture_output=True,
        text=True,
    ).stdout.strip()


async def _run_one_chain(client, run_job, fake_home: Path, iteration: int) -> None:
    tag = f"run{iteration}"
    today_iso = date.today().isoformat()
    fake_secret = "sk-proj-" + "aB3dE5fG7hI9jK1lM3nO5pQ7rS9tU1vW3xY5zA7b"

    # 1. FOUNDRY: product -> brief -> milestone -> ADR -> repo -> task -> prompt -> evidence -> shipped release
    prod = (
        await client.post(
            "build/products",
            json={
                "name": f"Node.js CI/CD Runner {tag}",
                "outcome": f"Cut local setup to 12 minutes for {tag}",
                "status": "idea",
            },
        )
    ).json()
    pid = prod["id"]

    brief = (await client.get(f"build/products/{pid}/brief")).json()
    r_brief = await client.put(
        f"build/products/{pid}/brief",
        json={
            "version": brief["version"],
            "problem": "Manual setup takes too long.",
            "audience": "Solo developers",
            "workaround": f"PRIVATE_WORKAROUND_{tag}",
            "constraints": [f"PRIVATE_CONSTRAINT_{tag}"],
            "privacy": f"PRIVATE_PRIVACY_{tag}",
            "platform": "macOS",
            "measure": "Setup completes in 12 minutes",
            "budget_note": f"PRIVATE_BUDGET_{tag}",
            "time_note": f"PRIVATE_TIME_{tag}",
            "must": ["Single command bootstrap"],
            "non_goals": ["Cloud hosting"],
            "decision": "build",
            "decision_reason": "Existing scripts lack deterministic checks.",
        },
    )
    assert r_brief.status_code == 200, r_brief.text

    ms = (
        await client.post(
            f"build/products/{pid}/milestones",
            json={
                "title": f"First Slice {tag}",
                "kind": "slice",
                "outcome": "Repeatable local bootstrap",
                "stop_condition": "Pilot finishes cleanly",
                "hours_available": 8.0,
                "status": "active",
            },
        )
    ).json()

    adr = (
        await client.post(
            "build/adrs",
            json={
                "product_id": pid,
                "title": f"Use Node.js with zero external daemon {tag}",
                "context": "Need fast CI/CD parity",
                "choice": "Node.js single CLI",
                "reason": "Runs identically in CI/CD and locally",
                "status": "accepted",
            },
        )
    ).json()
    assert adr["status"] == "accepted"

    repo_dir = fake_home / f"chain_repo_{tag}"
    _init_synth_repo(repo_dir)
    repo = (
        await client.post(
            "build/repos", json={"product_id": pid, "path": str(repo_dir)}
        )
    ).json()
    scan = await client.post(f"build/repos/{repo['id']}/scan")
    assert scan.status_code == 202
    await run_job(client, scan.json()["run"]["id"], expected="succeeded")

    task = (
        await client.post(
            "build/work",
            json={
                "product_id": pid,
                "milestone_id": ms["id"],
                "title": f"Bootstrap CLI {tag}",
                "detail": f"PRIVATE_DETAIL_{tag} edits src/worker.py",
                "notes": f"PRIVATE_NOTES_{tag}",
                "priority": 1,
                "estimate": {"low_hours": 2.0, "high_hours": 4.0},
                "files": [{"path": "src/worker.py"}],
                "criteria": [
                    {"text": "Bootstrap finishes in 12 minutes", "kind": "test"}
                ],
            },
        )
    ).json()
    cid = task["criteria"][0]["id"]

    # Coding prompt check
    prompt = (await client.get(f"build/work/{task['id']}/prompt")).json()
    assert "src/worker.py" in prompt["markdown"]
    assert prompt["commit"] is not None

    # Attach owner evidence with private output & secret (must stay out of shared release summary!)
    ev = await client.post(
        "build/evidence",
        json={
            "work_item_id": task["id"],
            "criterion_ids": [cid],
            "kind": "test_output",
            "title": "CLI smoke tests passed",
            "text": f"PRIVATE_TEST_OUTPUT_{tag} {fake_secret} 1 passed",
            "result": "passed",
        },
    )
    assert ev.status_code == 200
    assert fake_secret not in (ev.json()["text"] or "")

    task = (await client.get(f"build/work/{task['id']}")).json()
    task = (
        await client.patch(
            f"build/work/{task['id']}",
            json={"version": task["version"], "status": "done"},
        )
    ).json()
    assert task["status"] == "done"

    rel = (
        await client.post(
            f"build/products/{pid}/releases",
            json={
                "name": f"v1.{iteration}.0",
                "milestone_id": ms["id"],
                "checklist": [{"text": "Final check", "state": "ok"}],
            },
        )
    ).json()
    assert rel["ready"] is True
    shipped = (await client.post(f"build/releases/{rel['id']}/ship")).json()
    assert shipped["shipped_on"] is not None

    # Share shipped release to SIGNAL
    share_resp = await client.post(
        f"build/releases/{shipped['id']}/share",
        json={
            "to": "signal",
            "note": f"Shipped on {today_iso}; cut setup to 12 minutes using Node.js and CI/CD.",
        },
    )
    assert share_resp.status_code == 200, share_resp.text
    handoff = share_resp.json()
    assert handoff["status"] == "needs_approval"
    art_id = handoff["artifact_ids"][0]

    # 2. NOTHING VISIBLE IN SIGNAL BEFORE APPROVAL
    pre_inbox = (await client.get("content/inbox")).json()["items"]
    assert not any(
        any(a["id"] == art_id for a in item["artifacts"]) for item in pre_inbox
    )
    pre_idea = await client.post(
        "content/ideas",
        json={
            "title": f"Premature idea {tag}",
            "note": "Should fail before approval",
            "sources": [
                {"kind": "artifact", "title": "Unapproved", "artifact_id": art_id}
            ],
        },
    )
    assert pre_idea.status_code == 403

    # 3. APPROVE HANDOFF WITH EXACT PAYLOAD HASH
    approvals = (await client.get("approvals?status=pending")).json()["items"]
    ap = next(a for a in approvals if a["id"] == handoff["approval_id"])
    dec = await client.post(
        f"approvals/{ap['id']}/decision",
        json={"decision": "approve", "payload_hash": ap["payload_hash"]},
    )
    assert dec.status_code == 200 and dec.json()["status"] == "approved"

    # 4. CHECK SHARED TEXT: USEFUL TO A WRITER & NO EXCLUDED FIELDS (T-306!)
    shared_text = (await client.get(f"artifacts/{art_id}/content")).text
    for expected_piece in (
        f"Node.js CI/CD Runner {tag}",
        f"Cut local setup to 12 minutes for {tag}",
        f"v1.{iteration}.0",
        shipped["shipped_on"],
        f"First Slice {tag}",
        f"Bootstrap CLI {tag}",
        "1 of 1 acceptance criteria passed according to owner evidence",
        "Bootstrap finishes in 12 minutes",
        "Node.js single CLI",
        "CI/CD",
        "12 minutes",
    ):
        assert expected_piece in shared_text, (
            f"Missing writer-useful content: {expected_piece!r}\n{shared_text}"
        )

    for forbidden_piece in (
        f"PRIVATE_WORKAROUND_{tag}",
        f"PRIVATE_CONSTRAINT_{tag}",
        f"PRIVATE_PRIVACY_{tag}",
        f"PRIVATE_BUDGET_{tag}",
        f"PRIVATE_TIME_{tag}",
        f"PRIVATE_DETAIL_{tag}",
        f"PRIVATE_NOTES_{tag}",
        f"PRIVATE_TEST_OUTPUT_{tag}",
        "src/worker.py",
        str(repo_dir),
        fake_secret,
    ):
        assert forbidden_piece not in shared_text, (
            f"Excluded field leaked into shared artifact: {forbidden_piece!r}"
        )

    # 5. SIGNAL: INBOX -> IDEA -> DRAFT -> FALSE NUMBER CAUGHT -> CORRECT & CONFIRM -> READY -> EDIT CLEARS READY -> READY -> EXPORT
    inbox = (await client.get("content/inbox")).json()["items"]
    assert any(any(a["id"] == art_id for a in item["artifacts"]) for item in inbox)

    idea = (
        await client.post(
            "content/ideas",
            json={
                "title": f"Release story {tag}",
                "note": "Write up the release with verified numbers.",
                "sources": [
                    {
                        "kind": "artifact",
                        "title": f"Release v1.{iteration}.0",
                        "artifact_id": art_id,
                    }
                ],
            },
        )
    ).json()
    assert idea["privacy"] == "unsure"
    assert idea["sources"][0]["private"] is True

    idea = (
        await client.patch(
            f"content/ideas/{idea['id']}",
            json={
                "version": idea["version"],
                "privacy": "ok_to_publish",
                "sources": [
                    {
                        "id": idea["sources"][0]["id"],
                        "kind": "artifact",
                        "title": f"Release v1.{iteration}.0",
                        "artifact_id": art_id,
                        "private": False,
                    }
                ],
            },
        )
    ).json()

    # Generate mock draft via worker
    gen = await client.post(
        f"content/ideas/{idea['id']}/drafts", json={"format": "post"}
    )
    assert gen.status_code == 202
    draft_id = gen.json()["draft"]["id"]
    await run_job(client, gen.json()["run"]["id"], expected="succeeded")
    draft = (await client.get(f"content/drafts/{draft_id}")).json()
    assert draft["status"] == "editing"

    # Put a FALSE number (99 minutes) into block 1 -> must be caught!
    b0 = draft["blocks"][0]["id"]
    draft = (
        await client.put(
            f"content/drafts/{draft_id}/blocks",
            json={
                "version": draft["version"],
                "blocks": [
                    {
                        "id": b0,
                        "text": f"Shipped v1.{iteration}.0 and cut local setup to 99 minutes.",
                        "alt_text": None,
                    }
                ],
            },
        )
    ).json()
    claim0 = draft["claims"][0]
    assert any("99" in m for m in claim0["mismatch"]), claim0
    bad_confirm = await client.patch(
        f"content/claims/{claim0['id']}",
        json={
            "kind": "measured",
            "status": "confirmed",
            "source": {"artifact_id": art_id},
        },
    )
    assert bad_confirm.status_code == 422
    assert bad_confirm.json()["error"]["code"] == "number_not_in_source"

    # Correct to 12 minutes -> mismatch clears -> confirm -> ready!
    draft = (
        await client.put(
            f"content/drafts/{draft_id}/blocks",
            json={
                "version": draft["version"],
                "blocks": [
                    {
                        "id": b0,
                        "text": f"Shipped v1.{iteration}.0 and cut local setup to 12 minutes.",
                        "alt_text": None,
                    }
                ],
            },
        )
    ).json()
    for c in draft["claims"]:
        assert c["mismatch"] == [], c
        draft = (
            await client.patch(
                f"content/claims/{c['id']}",
                json={
                    "kind": "measured",
                    "status": "confirmed",
                    "source": {"artifact_id": art_id},
                },
            )
        ).json()

    r_ready1 = await client.post(
        f"content/drafts/{draft_id}/ready", json={"version": draft["version"]}
    )
    assert r_ready1.status_code == 200, r_ready1.text
    draft = r_ready1.json()
    assert draft["status"] == "ready"
    assert draft["ready_sha256"] is not None

    # Edit clears ready!
    draft = (
        await client.put(
            f"content/drafts/{draft_id}/blocks",
            json={
                "version": draft["version"],
                "blocks": [
                    {
                        "id": b0,
                        "text": f"Shipped v1.{iteration}.0 today and cut local setup to 12 minutes.",
                        "alt_text": None,
                    }
                ],
            },
        )
    ).json()
    assert draft["status"] == "editing"
    assert draft["ready_sha256"] is None
    assert (await client.get(f"content/drafts/{draft_id}/export")).status_code == 409

    # Re-confirm stale claim -> ready again -> export & hash check!
    for c in draft["claims"]:
        if c["status"] != "confirmed":
            draft = (
                await client.patch(
                    f"content/claims/{c['id']}",
                    json={
                        "kind": "measured",
                        "status": "confirmed",
                        "source": {"artifact_id": art_id},
                    },
                )
            ).json()
    draft = (
        await client.post(
            f"content/drafts/{draft_id}/ready", json={"version": draft["version"]}
        )
    ).json()
    assert draft["status"] == "ready"

    expected_sha = writing.fingerprint(
        draft["format"],
        [writing.Part(b["text"], b["alt_text"]) for b in draft["blocks"]],
    )
    exp_txt = await client.get(f"content/drafts/{draft_id}/export?format=text")
    assert exp_txt.status_code == 200
    assert exp_txt.headers["X-Approved-SHA256"] == draft["ready_sha256"] == expected_sha
    assert f"Shipped v1.{iteration}.0 today" in exp_txt.text

    exp_md = await client.get(f"content/drafts/{draft_id}/export?format=md")
    assert exp_md.status_code == 200
    assert exp_md.headers["X-Approved-SHA256"] == expected_sha

    # 6. PUBLICATION -> METRICS (CSV) -> ANALYTICS ENGAGEMENT WITH DENOMINATOR
    post_url = f"https://x.com/qa_chain/status/{800000000 + iteration}"
    pub = (
        await client.post(
            "content/publications",
            json={
                "draft_id": draft_id,
                "platform": "x",
                "url": post_url,
                "published_on": today_iso,
                "text_changed": False,
            },
        )
    ).json()
    assert pub["approved_sha256"] == expected_sha

    csv_body = (
        "url,measured_on,impressions,likes,replies,reposts,clicks\n"
        f"{post_url},{today_iso},500,25,5,10,10\n"
    )
    parsed = (await client.post("content/metrics/parse", json={"csv": csv_body})).json()
    assert len(parsed["rows"]) == 1
    assert (
        await client.post("content/metrics", json={"rows": parsed["rows"]})
    ).status_code == 200

    analytics = (await client.get("content/analytics")).json()
    row = next(p for p in analytics["posts"] if p["publication"]["id"] == pub["id"])
    assert row["engagement"] == {
        "value": 50 / 500,
        "numerator": 50,
        "denominator": 500,
    }


async def test_phase4_full_chain_runs_twice_on_same_database(
    client, tmp_path, monkeypatch, run_job
):
    fake_home = (tmp_path / "home").resolve()
    fake_home.mkdir()
    monkeypatch.setenv("HOME", str(fake_home))

    # Run the entire chain TWICE back-to-back on the SAME database state!
    await _run_one_chain(client, run_job, fake_home, iteration=1)
    await _run_one_chain(client, run_job, fake_home, iteration=2)

    pubs = (await client.get("content/publications")).json()["items"]
    assert len(pubs) == 2


async def test_chain_approval_reject_expiry_and_changed_artifact(client):
    # Create a shipped release in FOUNDRY to share three times
    prod = (
        await client.post(
            "build/products",
            json={"name": "Approval Gate Product", "outcome": "Verify gate integrity"},
        )
    ).json()
    pid = prod["id"]
    task = (
        await client.post(
            "build/work",
            json={
                "product_id": pid,
                "title": "Gate task",
                "criteria": [{"text": "Gate criterion", "kind": "test"}],
            },
        )
    ).json()
    cid = task["criteria"][0]["id"]
    await client.post(
        "build/evidence",
        json={
            "work_item_id": task["id"],
            "criterion_ids": [cid],
            "kind": "owner",
            "title": "Passed",
            "result": "passed",
        },
    )
    task = (await client.get(f"build/work/{task['id']}")).json()
    await client.patch(
        f"build/work/{task['id']}", json={"version": task["version"], "status": "done"}
    )
    rel = (
        await client.post(
            f"build/products/{pid}/releases",
            json={"name": "v2.0.0", "checklist": [{"text": "Ready", "state": "ok"}]},
        )
    ).json()
    shipped = (await client.post(f"build/releases/{rel['id']}/ship")).json()

    # 1. REJECTED approval -> never in inbox, SIGNAL gets 403
    h_rej = (
        await client.post(
            f"build/releases/{shipped['id']}/share",
            json={"to": "signal", "note": "reject me"},
        )
    ).json()
    ap_rej = next(
        a
        for a in (await client.get("approvals?status=pending")).json()["items"]
        if a["id"] == h_rej["approval_id"]
    )
    r_rej = await client.post(
        f"approvals/{ap_rej['id']}/decision",
        json={"decision": "reject", "payload_hash": ap_rej["payload_hash"]},
    )
    assert r_rej.status_code == 200 and r_rej.json()["status"] == "rejected"
    assert not any(
        any(a["id"] == h_rej["artifact_ids"][0] for a in item["artifacts"])
        for item in (await client.get("content/inbox")).json()["items"]
    )
    assert (
        await client.post(
            "content/ideas",
            json={
                "title": "Use rejected artifact",
                "sources": [
                    {
                        "kind": "artifact",
                        "title": "Rejected",
                        "artifact_id": h_rej["artifact_ids"][0],
                    }
                ],
            },
        )
    ).status_code == 403

    # 2. EXPIRED approval -> 409 on decision, never in inbox, SIGNAL gets 403
    h_exp = (
        await client.post(
            f"build/releases/{shipped['id']}/share",
            json={"to": "signal", "note": "expire me"},
        )
    ).json()
    ap_exp = next(
        a
        for a in (await client.get("approvals?status=pending")).json()["items"]
        if a["id"] == h_exp["approval_id"]
    )
    async with engine.begin() as db:
        await execute(
            db,
            "update core.approvals set expires_at=now()-interval '5 minutes' where id=:i",
            i=ap_exp["id"],
        )
    r_exp = await client.post(
        f"approvals/{ap_exp['id']}/decision",
        json={"decision": "approve", "payload_hash": ap_exp["payload_hash"]},
    )
    assert r_exp.status_code == 409
    assert (
        await client.post(
            "content/ideas",
            json={
                "title": "Use expired artifact",
                "sources": [
                    {
                        "kind": "artifact",
                        "title": "Expired",
                        "artifact_id": h_exp["artifact_ids"][0],
                    }
                ],
            },
        )
    ).status_code == 403

    # 3a. CHANGED ARTIFACT (sha256 mutated after request) -> 409 Scope changed on decision, SIGNAL gets 403
    h_chg = (
        await client.post(
            f"build/releases/{shipped['id']}/share",
            json={"to": "signal", "note": "change sha"},
        )
    ).json()
    ap_chg = next(
        a
        for a in (await client.get("approvals?status=pending")).json()["items"]
        if a["id"] == h_chg["approval_id"]
    )
    async with engine.begin() as db:
        await execute(
            db,
            "update core.artifacts set sha256=:s where id=:i",
            s="0" * 64,
            i=h_chg["artifact_ids"][0],
        )
    r_chg = await client.post(
        f"approvals/{ap_chg['id']}/decision",
        json={"decision": "approve", "payload_hash": ap_chg["payload_hash"]},
    )
    assert r_chg.status_code == 409
    assert (
        await client.post(
            "content/ideas",
            json={
                "title": "Use changed artifact",
                "sources": [
                    {
                        "kind": "artifact",
                        "title": "Changed",
                        "artifact_id": h_chg["artifact_ids"][0],
                    }
                ],
            },
        )
    ).status_code == 403

    # 3b. ON-DISK BYTES TAMPERED AFTER REQUEST -> SIGNAL refuses to read corrupt bytes (503)
    h_disk = (
        await client.post(
            f"build/releases/{shipped['id']}/share",
            json={"to": "signal", "note": "tamper disk"},
        )
    ).json()
    ap_disk = next(
        a
        for a in (await client.get("approvals?status=pending")).json()["items"]
        if a["id"] == h_disk["approval_id"]
    )
    art_meta = (await client.get(f"artifacts/{h_disk['artifact_ids'][0]}")).json()
    # Approve first, then tamper with the stored bytes on disk
    dec_disk = await client.post(
        f"approvals/{ap_disk['id']}/decision",
        json={"decision": "approve", "payload_hash": ap_disk["payload_hash"]},
    )
    assert dec_disk.status_code == 200
    blob_path = records.DATA / "artifacts" / art_meta["sha256"]
    blob_path.write_bytes(b"TAMPERED_BYTES_AFTER_APPROVAL")
    r_tamper = await client.post(
        "content/ideas",
        json={
            "title": "Use tampered bytes",
            "sources": [
                {
                    "kind": "artifact",
                    "title": "Tampered",
                    "artifact_id": h_disk["artifact_ids"][0],
                }
            ],
        },
    )
    assert r_tamper.status_code == 503
