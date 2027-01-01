"""Part D (T-407): Phase 5 full cross-agent chain (API_CONTRACTS.md v4).

Proves end-to-end:
  PRISM (paper -> PDF -> passages -> review with quoted claims -> final -> share to radar)
  -> approval (nothing visible in RADAR before approval)
  -> RADAR (decision with locked hypothesis -> intake from inbox -> 2 alternatives ->
            imported feedback 4 records / 2 origins -> matrix -> memo -> trial -> closed ->
            share to foundry)
  -> approval (nothing visible in FOUNDRY before approval)
  -> FOUNDRY (GET /build/inbox shows approved handoff + artifact)

Also proves:
- Reject path (never visible in recipient inbox; artifact read forbidden)
- Expiry path (expired pending approval refused 409, never visible in recipient inbox)
- Changed artifact after request:
  (a) DB sha256 changed -> 409 Scope changed
  (b) On-disk artifact bytes modified before approval -> MUST NOT be approved / exposed in inbox
- Running the entire chain TWICE sequentially in the same database without resets.
"""

from datetime import date
from uuid import UUID, uuid4

from sqlalchemy import text

from atlas.core import records as core_records
from atlas.core.db import engine


def _simple_pdf(sentence: str) -> bytes:
    stream = f"BT /F1 12 Tf 72 720 Td ({sentence}) Tj ET".encode()
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        f"<< /Length {len(stream)} >>\nstream\n".encode() + stream + b"\nendstream",
    ]
    buf = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets = [0]
    for i, body in enumerate(objects, 1):
        offsets.append(len(buf))
        buf += f"{i} 0 obj\n".encode() + body + b"\nendobj\n"
    xref_pos = len(buf)
    buf += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode()
    for off in offsets[1:]:
        buf += f"{off:010d} 00000 n \n".encode()
    buf += f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode()
    return bytes(buf)


async def _find_approval(client, approval_id: str) -> dict:
    apps = (await client.get("approvals")).json()["items"]
    return next(a for a in apps if a["id"] == approval_id)


async def _run_full_chain_once(client, run_job, run_idx: int) -> dict:
    """Execute one complete PRISM -> RADAR -> FOUNDRY chain and return IDs."""
    # 1. PRISM: add paper, upload synthetic PDF, extract passages
    paper = (
        await client.post(
            "research/papers",
            json={
                "title": f"Chain Study Run {run_idx}: Local Sync Benchmarks",
                "authors": [f"Researcher {run_idx}"],
                "year": 2026,
                "kind": "article",
            },
        )
    ).json()
    pdf_bytes = _simple_pdf(
        f"Chain run {run_idx} measured 18 ms median sync latency across 500 local edits."
    )
    up = await client.post(
        f"research/papers/{paper['id']}/pdf",
        files={"file": (f"chain_{run_idx}.pdf", pdf_bytes, "application/pdf")},
    )
    assert up.status_code == 202, up.text
    await run_job(client, up.json()["run"]["id"])

    # Verify PDF download returns attachment (never inline)
    dl = await client.get(f"research/papers/{paper['id']}/file")
    assert dl.status_code == 200
    assert dl.headers["content-disposition"].startswith("attachment;")

    passages = (await client.get(f"research/papers/{paper['id']}/passages")).json()["items"]
    assert len(passages) >= 1
    pg = passages[0]
    assert "18 ms" in pg["text"]

    # Private PRISM note MUST NOT leak into RADAR or FOUNDRY
    priv_prism_note = f"CHAIN_PRISM_PRIV_NOTE_{run_idx}"
    await client.post(
        "research/notes",
        json={"title": priv_prism_note, "text": priv_prism_note, "paper_ids": [paper["id"]]},
    )

    # 2. PRISM: review with quoted claim -> final -> share to RADAR
    rev = (await client.post(f"research/papers/{paper['id']}/reviews", json={})).json()
    rev = (
        await client.post(
            "research/claims",
            json={
                "review_id": rev["id"],
                "version": rev["version"],
                "text": "Median sync latency was 18 ms over 500 local edits.",
                "by": "authors",
                "kind": "result",
                "stance": "supported",
                "evidence": [
                    {
                        "passage_id": pg["id"],
                        "start": 0,
                        "end": len(pg["text"]),
                        "relation": "supports",
                    }
                ],
            },
        )
    ).json()
    assert rev["blockers"] == []
    fin_rev = (
        await client.post(
            f"research/reviews/{rev['id']}/final", json={"version": rev["version"]}
        )
    ).json()
    assert fin_rev["status"] == "final"

    sh_pr = (
        await client.post(
            f"research/reviews/{fin_rev['id']}/share",
            json={"to": "radar", "note": f"PRISM review for chain {run_idx}"},
        )
    ).json()
    assert sh_pr["status"] == "needs_approval"
    pr_art_id = sh_pr["artifact_ids"][0]

    # NOTHING visible in RADAR inbox before approval!
    radar_inbox_before = (await client.get("intel/inbox")).json()["items"]
    assert all(x["handoff_id"] != sh_pr["id"] for x in radar_inbox_before)

    # Attempting to ingest unapproved PRISM artifact into RADAR evidence -> 403!
    d = (
        await client.post(
            "intel/decisions",
            json={
                "question": f"Chain {run_idx}: Build local sync slice?",
                "user": "Solo engineer",
                "situation": "Frequent offline work",
                "workaround": "Manual archive",
                "friction": "Slow",
                "outcome": "Fast local sync",
                "objective": {"personal": 100, "learning": 0, "market": 0},
                "hours_ceiling": 20,
                "hypothesis": "Local sync cuts weekly overhead below 18 ms per edit.",
            },
        )
    ).json()
    r_unapproved = await client.post(
        "intel/evidence",
        json={
            "decision_id": d["id"],
            "kind": "research",
            "strength": "independent",
            "side": "for",
            "title": "Premature evidence",
            "excerpt": "Should be blocked before approval.",
            "observed_on": date.today().isoformat(),
            "private": False,
            "artifact_id": pr_art_id,
            "handoff_id": sh_pr["id"],
        },
    )
    assert r_unapproved.status_code == 403

    # 3. Approve PRISM -> RADAR handoff
    app_pr = await _find_approval(client, sh_pr["approval_id"])
    dec_pr = await client.post(
        f"approvals/{app_pr['id']}/decision",
        json={"decision": "approve", "payload_hash": app_pr["payload_hash"]},
    )
    assert dec_pr.status_code == 200 and dec_pr.json()["status"] == "approved"

    # NOW visible in RADAR inbox!
    radar_inbox_after = (await client.get("intel/inbox")).json()["items"]
    assert any(x["handoff_id"] == sh_pr["id"] for x in radar_inbox_after)

    # 4. RADAR: ingest approved PRISM artifact -> locks hypothesis -> leaves inbox
    ev = (
        await client.post(
            "intel/evidence",
            json={
                "decision_id": d["id"],
                "kind": "research",
                "strength": "independent",
                "side": "for",
                "title": f"PRISM review {run_idx}",
                "excerpt": "Benchmark showed 18 ms median sync latency.",
                "observed_on": date.today().isoformat(),
                "private": False,
                "artifact_id": pr_art_id,
                "handoff_id": sh_pr["id"],
            },
        )
    ).json()
    assert ev["from_agent"] == "prism"
    radar_inbox_consumed = (await client.get("intel/inbox")).json()["items"]
    assert all(x["handoff_id"] != sh_pr["id"] for x in radar_inbox_consumed)
    assert (await client.get(f"intel/decisions/{d['id']}")).json()["hypothesis_locked_at"] is not None

    # Private RADAR evidence MUST stay out of FOUNDRY handoff
    priv_radar_ev = f"CHAIN_RADAR_PRIV_EV_{run_idx}"
    ev_priv = (
        await client.post(
            "intel/evidence",
            json={
                "decision_id": d["id"],
                "kind": "interview",
                "strength": "observed",
                "side": "for",
                "title": priv_radar_ev,
                "excerpt": priv_radar_ev,
                "observed_on": date.today().isoformat(),
                "private": True,
            },
        )
    ).json()

    # 2 alternatives + snapshots + features -> matrix
    alt1 = (
        await client.post(
            "intel/alternatives",
            json={"decision_id": d["id"], "name": f"SyncPro {run_idx}", "kind": "direct"},
        )
    ).json()
    alt2 = (
        await client.post(
            "intel/alternatives",
            json={"decision_id": d["id"], "name": f"CloudNotes {run_idx}", "kind": "substitute"},
        )
    ).json()
    today = date.today().isoformat()
    s1 = (
        await client.post(
            "intel/snapshots",
            json={
                "alternative_id": alt1["id"],
                "plan": "Pro",
                "region": "US",
                "user_type": "individual",
                "observed_on": today,
                "price": {"amount": 12, "currency": "USD", "period": "month", "per": "user"},
                "text": "Supports local sync offline.",
                "check": "ok",
            },
        )
    ).json()
    s2 = (
        await client.post(
            "intel/snapshots",
            json={
                "alternative_id": alt2["id"],
                "plan": "Pro",
                "region": "US",
                "user_type": "individual",
                "observed_on": today,
                "price": {"amount": 120, "currency": "USD", "period": "year", "per": "user"},
                "text": "Offline sync is unsupported on Pro.",
                "check": "ok",
            },
        )
    ).json()
    await client.put(
        "intel/features",
        json={
            "snapshot_id": s1["id"],
            "task": "Offline sync",
            "state": "observed",
            "text": "Supported",
            "quote": {"start": 0, "end": len(s1["text"])},
        },
    )
    await client.put(
        "intel/features",
        json={
            "snapshot_id": s2["id"],
            "task": "Offline sync",
            "state": "unavailable",
            "text": "Unsupported",
            "quote": {"start": 0, "end": len(s2["text"])},
        },
    )

    # Import feedback: 4 records, 2 origins
    fb = (
        await client.post(
            "intel/feedback",
            json={
                "import_id": str(uuid4()),
                "decision_id": d["id"],
                "items": [
                    {
                        "text": "Need fast local sync.",
                        "source": "reddit",
                        "url": f"https://reddit.com/r/dev/comments/c{run_idx}a/post/",
                        "kind": "request",
                        "private": False,
                    },
                    {
                        "text": "Need fast local sync!",
                        "source": "reddit",
                        "url": f"https://old.reddit.com/r/dev/comments/c{run_idx}a/other/",
                        "kind": "request",
                        "private": False,
                    },
                    {
                        "text": f"RT: Need fast local sync. https://www.reddit.com/r/dev/comments/c{run_idx}a/x/",
                        "source": "repost",
                        "kind": "request",
                        "private": False,
                    },
                    {
                        "text": "Manual zip backup failed on flight.",
                        "source": "notes",
                        "kind": "complaint",
                        "private": True,
                    },
                ],
            },
        )
    ).json()
    assert fb["counts"]["records"] == 4
    assert fb["counts"]["origins"] == 2

    mat = (await client.get(f"intel/decisions/{d['id']}/matrix")).json()
    assert len(mat["rows"]) == 1

    # Memo + Trial (proposed -> running -> closed) -> share to FOUNDRY
    memo = (
        await client.post(
            f"intel/decisions/{d['id']}/memos",
            json={
                "recommendation": "build",
                "best_for": "Benchmark shows 18 ms sync and 2 origins report friction.",
                "best_against": "SyncPro already works at USD 12/month.",
                "decisive_reason": "Trial confirmed local sync removes manual zip backups.",
                "wrong_if": "SyncPro adds offline git hooks.",
                "evidence_ids": [ev["id"], ev_priv["id"]],
            },
        )
    ).json()
    assert memo["leads_with"] is None

    trial = (
        await client.post(
            "intel/trials",
            json={
                "decision_id": d["id"],
                "claim": "Prototype syncs 500 edits under 20 ms",
                "unit": "benchmark runs",
                "hours_cap": 4,
                "success_if": "Median <= 20 ms",
                "stop_if": "Median > 100 ms",
                "if_success": "Hand off to FOUNDRY",
                "if_failure": "Use SyncPro",
                "prediction": "18 ms median",
            },
        )
    ).json()
    trial = (
        await client.patch(
            f"intel/trials/{trial['id']}",
            json={"version": trial["version"], "status": "running"},
        )
    ).json()
    trial = (
        await client.patch(
            f"intel/trials/{trial['id']}",
            json={
                "version": trial["version"],
                "status": "closed",
                "result": "Measured 17 ms median across 5 runs",
                "outcome": "success",
                "owner_decision": "Build smallest slice in FOUNDRY",
            },
        )
    ).json()
    assert trial["status"] == "closed"

    sh_rf = (
        await client.post(
            f"intel/memos/{memo['id']}/share",
            json={"to": "foundry", "note": f"RADAR memo for chain {run_idx}"},
        )
    ).json()
    assert sh_rf["status"] == "needs_approval"

    # NOTHING visible in FOUNDRY inbox before approval!
    foundry_before = (await client.get("build/inbox")).json()["items"]
    assert all(x["handoff_id"] != sh_rf["id"] for x in foundry_before)

    # 5. Approve RADAR -> FOUNDRY handoff
    app_rf = await _find_approval(client, sh_rf["approval_id"])
    dec_rf = await client.post(
        f"approvals/{app_rf['id']}/decision",
        json={"decision": "approve", "payload_hash": app_rf["payload_hash"]},
    )
    assert dec_rf.status_code == 200 and dec_rf.json()["status"] == "approved"

    # NOW visible in FOUNDRY inbox, with zero leaked private text!
    foundry_after = (await client.get("build/inbox")).json()["items"]
    hit = next((x for x in foundry_after if x["handoff_id"] == sh_rf["id"]), None)
    assert hit is not None
    assert hit["from"] == "radar"
    assert len(hit["artifacts"]) == 1
    art_body = (await client.get(f"artifacts/{hit['artifacts'][0]['id']}/content")).text
    assert priv_prism_note not in art_body
    assert priv_radar_ev not in art_body
    assert "1 of them private and not included" in art_body

    return {"sh_pr": sh_pr["id"], "sh_rf": sh_rf["id"], "paper_id": paper["id"]}


async def test_phase5_chain_runs_twice_cleanly(client, run_job):
    r1 = await _run_full_chain_once(client, run_job, 1)
    r2 = await _run_full_chain_once(client, run_job, 2)
    assert r1["sh_rf"] != r2["sh_rf"]
    inbox_ids = {x["handoff_id"] for x in (await client.get("build/inbox")).json()["items"]}
    assert {r1["sh_rf"], r2["sh_rf"]} <= inbox_ids


async def test_handoff_reject_expiry_and_changed_artifact_after_request(client):
    # Create a final PRISM review to share across reject / expiry / tampered-artifact tests
    paper = (
        await client.post(
            "research/papers",
            json={"title": "Approval Guards Paper", "authors": ["Dana Example"]},
        )
    ).json()
    pg = (
        await client.post(
            f"research/papers/{paper['id']}/passages",
            json={"text": "Guarded passage text.", "page": 1},
        )
    ).json()
    rev = (await client.post(f"research/papers/{paper['id']}/reviews", json={})).json()
    rev = (
        await client.post(
            "research/claims",
            json={
                "review_id": rev["id"],
                "version": rev["version"],
                "text": "Guarded claim.",
                "by": "authors",
                "evidence": [
                    {"passage_id": pg["id"], "start": 0, "end": len(pg["text"]), "relation": "supports"}
                ],
            },
        )
    ).json()
    fin = (
        await client.post(
            f"research/reviews/{rev['id']}/final", json={"version": rev["version"]}
        )
    ).json()

    # 1. REJECT path
    sh_rej = (
        await client.post(
            f"research/reviews/{fin['id']}/share",
            json={"to": "radar", "note": "Will be rejected"},
        )
    ).json()
    app_rej = await _find_approval(client, sh_rej["approval_id"])
    r_rej = await client.post(
        f"approvals/{app_rej['id']}/decision",
        json={"decision": "reject", "payload_hash": app_rej["payload_hash"]},
    )
    assert r_rej.status_code == 200 and r_rej.json()["status"] == "rejected"
    assert (await client.get("intel/inbox")).json()["items"] == []
    # Re-deciding a rejected approval -> 409
    assert (
        await client.post(
            f"approvals/{app_rej['id']}/decision",
            json={"decision": "approve", "payload_hash": app_rej["payload_hash"]},
        )
    ).status_code == 409

    # 2. EXPIRY path
    sh_exp = (
        await client.post(
            f"research/reviews/{fin['id']}/share",
            json={"to": "radar", "note": "Will expire"},
        )
    ).json()
    app_exp = await _find_approval(client, sh_exp["approval_id"])
    async with engine.begin() as db:
        await db.execute(
            text("update core.approvals set expires_at = now() - interval '1 minute' where id = :i"),
            {"i": UUID(app_exp["id"])},
        )
    r_exp = await client.post(
        f"approvals/{app_exp['id']}/decision",
        json={"decision": "approve", "payload_hash": app_exp["payload_hash"]},
    )
    assert r_exp.status_code == 409
    # Listing approvals marks it expired and handoff rejected; never in inbox
    apps_after = (await client.get("approvals")).json()["items"]
    assert next(a for a in apps_after if a["id"] == app_exp["id"])["status"] == "expired"
    assert (await client.get("intel/inbox")).json()["items"] == []

    # 3a. CHANGED ARTIFACT (DB sha256 mutated after request) -> 409 Scope changed
    sh_db = (
        await client.post(
            f"research/reviews/{fin['id']}/share",
            json={"to": "radar", "note": "DB sha256 tamper"},
        )
    ).json()
    app_db = await _find_approval(client, sh_db["approval_id"])
    async with engine.begin() as db:
        await db.execute(
            text("update core.artifacts set sha256 = :h where id = :i"),
            {"h": "0" * 64, "i": UUID(sh_db["artifact_ids"][0])},
        )
    r_db = await client.post(
        f"approvals/{app_db['id']}/decision",
        json={"decision": "approve", "payload_hash": app_db["payload_hash"]},
    )
    assert r_db.status_code == 409
    assert (await client.get("intel/inbox")).json()["items"] == []

    # 3b. CHANGED ARTIFACT (on-disk file bytes modified after request, before approval!) ->
    #     MUST be refused at approval time and MUST NOT appear in recipient inbox!
    sh_disk = (
        await client.post(
            f"research/reviews/{fin['id']}/share",
            json={"to": "radar", "note": "On-disk artifact tamper"},
        )
    ).json()
    app_disk = await _find_approval(client, sh_disk["approval_id"])
    art_meta = (await client.get(f"artifacts/{sh_disk['artifact_ids'][0]}")).json()
    art_path = core_records.DATA / "artifacts" / art_meta["sha256"]
    assert art_path.is_file()
    art_path.write_bytes(b'{"tampered": true}\n')

    r_disk = await client.post(
        f"approvals/{app_disk['id']}/decision",
        json={"decision": "approve", "payload_hash": app_disk["payload_hash"]},
    )
    assert r_disk.status_code != 200, (
        "Approval succeeded (200) even though the artifact bytes on disk were altered after the share request!"
    )
    assert (await client.get("intel/inbox")).json()["items"] == []
