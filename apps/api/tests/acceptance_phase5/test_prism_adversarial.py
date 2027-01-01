"""Part C (T-407): Independent adversarial review of PRISM (/research).

Covers API_CONTRACTS.md v4 and v4.1 (including T-403 A..M) through the real API
against isolated database atlas_test_agy5:
- Exact quotes (Unicode code-point offsets, end exclusive, server-sliced, bounds/empty refused)
- Verified identifiers (typed IDs stay unverified, arXiv import verifies only matching title,
  editing title/doi/arxiv_id resets to unverified, duplicate skip does not verify manual entry,
  invalid DOI/arXiv 422, arXiv disabled by default)
- Claims with contradicting quotes only (blocks final for authors' claims AND never justifies numbers)
- Numbers only from supporting quotes (claims & results: scientific notation, units, negative/sign,
  reference numbers like Table 2 / [12] / Smith et al. (2024), cross-paper citations & delete guard)
- Final review freeze (409 final on edits, claims, results, suggestions) & compare rules
- Locked reproduction plans (blockers before lock, immutable plan/seeds/papers after lock + DB triggers,
  append-only deviations, recorded vs sandbox runs, finish/abandon rules)
- Checksum of sandbox code/output (exact UTF-8 SHA-256 approval, 409 not_approved on mismatch or retry,
  masked stdout/observations, strict last-line JSON, NaN/no-JSON failure kept in history, sandbox isolation)
- Private notes, annotations, and run notes/code/stdout absent from exports, shares, chat contexts,
  activity, search, and non-mock suggestions
- Merges and undo (preprint + article merge, hidden other_id 404, merged_from versions, preserved
  passages/reviews/identifiers/collections/notes, in_use delete guard, unmerge restores paper,
  not_merged 409 on own version)
"""

import hashlib
import json
from uuid import UUID

import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from atlas.agents.prism import arxiv
from atlas.agents.prism import output as prism_output
from atlas.agents.prism import suggest as prism_suggest
from atlas.core.db import engine


async def _add_paper(
    client,
    *,
    title: str = "Synthetic Transformer Analysis",
    authors: list[str] | None = None,
    year: int = 2025,
    kind: str = "article",
    doi: str | None = None,
    arxiv_id: str | None = None,
    abstract: str | None = "Abstract text about latency.",
    allow_similar: bool = False,
) -> dict:
    payload = {
        "title": title,
        "authors": authors if authors is not None else ["Ada Example"],
        "year": year,
        "kind": kind,
        "doi": doi,
        "arxiv_id": arxiv_id,
        "abstract": abstract,
        "allow_similar": allow_similar,
    }
    r = await client.post("research/papers", json=payload)
    assert r.status_code == 200, r.text
    return r.json()


async def _paste_passage(
    client, paper_id: str, text_body: str, page: int = 1, section: str = "Results"
) -> dict:
    r = await client.post(
        f"research/papers/{paper_id}/passages",
        json={"text": text_body, "page": page, "section": section},
    )
    assert r.status_code == 200, r.text
    return r.json()


# ---------------------------------------------------------------------------
# 1. Exact quotes (Unicode offsets, server-read, bounds & empty rejected)
# ---------------------------------------------------------------------------


async def test_exact_quotes_unicode_offsets_and_bounds(client):
    p = await _add_paper(client, title="Unicode Quote Paper")
    # Include multi-byte Unicode (em-dash, emoji, Greek alpha) to verify code-point indexing!
    passage_text = "Model α—β achieved 91.5% accuracy 🚀 on SQuAD."
    pg = await _paste_passage(client, p["id"], passage_text)
    rev = (await client.post(f"research/papers/{p['id']}/reviews", json={})).json()

    sub = "91.5% accuracy 🚀"
    start = passage_text.index(sub)
    end = start + len(sub)

    # Valid exact Unicode span -> server cuts exact quote
    r_ok = await client.post(
        "research/claims",
        json={
            "review_id": rev["id"],
            "version": rev["version"],
            "text": "The model reached 91.5% accuracy.",
            "by": "authors",
            "kind": "result",
            "stance": "supported",
            "evidence": [
                {"passage_id": pg["id"], "start": start, "end": end, "relation": "supports"}
            ],
        },
    )
    assert r_ok.status_code == 200, r_ok.text
    rev = r_ok.json()
    assert rev["claims"][0]["evidence"][0]["quote"] == sub
    assert rev["claims"][0]["missing_numbers"] == []

    # Out-of-bounds, inverted, whitespace-only spans -> 422
    for bad_start, bad_end in (
        (0, len(passage_text) + 1),
        (10, 5),
        (passage_text.index(" "), passage_text.index(" ") + 1),
    ):
        r_bad = await client.post(
            "research/claims",
            json={
                "review_id": rev["id"],
                "version": rev["version"],
                "text": "Bad span claim",
                "by": "authors",
                "evidence": [
                    {
                        "passage_id": pg["id"],
                        "start": bad_start,
                        "end": bad_end,
                        "relation": "supports",
                    }
                ],
            },
        )
        assert r_bad.status_code == 422, f"Span ({bad_start}, {bad_end}) not rejected"

    # Passage immutability: DB trigger blocks SQL UPDATE on research.passages
    with pytest.raises(DBAPIError):
        async with engine.begin() as db:
            await db.execute(
                text("update research.passages set text = 'tampered' where id = :i"),
                {"i": UUID(pg["id"])},
            )


# ---------------------------------------------------------------------------
# 2. Verified identifiers & arXiv opt-in intake
# ---------------------------------------------------------------------------


async def test_verified_identifiers_and_arxiv_intake(client, run_job, monkeypatch):
    # Invalid DOI and invalid arXiv ID -> 422
    assert (
        await client.post(
            "research/papers",
            json={"title": "Bad DOI", "doi": "not-a-doi"},
        )
    ).status_code == 422
    assert (
        await client.post(
            "research/papers",
            json={"title": "Bad arXiv", "arxiv_id": "9999.99999"},
        )
    ).status_code == 422

    # Manually typed valid DOI + arXiv ID ALWAYS stay unverified; setting identifiers in payload -> 422
    assert (
        await client.post(
            "research/papers",
            json={"title": "Forge verified", "identifiers": "verified"},
        )
    ).status_code == 422
    manual = await _add_paper(
        client,
        title="Manual Typed Paper",
        arxiv_id="2401.00011v1",
        doi="10.1234/manual.1",
    )
    assert manual["identifiers"] == "unverified"
    assert manual["source"] == "manual"

    # Duplicate DOI or arXiv ID (even different version suffix v2) -> 409 duplicate
    r_dup = await client.post(
        "research/papers",
        json={"title": "Another Title", "arxiv_id": "2401.00011v2"},
    )
    assert r_dup.status_code == 409
    assert r_dup.json()["error"]["code"] == "duplicate"
    assert r_dup.json()["error"]["details"]["id"] == manual["id"]

    # arXiv is OFF by default; searching while disabled -> 409 disabled
    srcs = (await client.get("research/sources")).json()["items"]
    assert srcs[0]["id"] == "arxiv" and srcs[0]["enabled"] is False
    r_off = await client.post(
        "research/search", json={"source": "arxiv", "query": "synthetic", "max": 5}
    )
    assert r_off.status_code == 409
    assert r_off.json()["error"]["code"] == "disabled"

    # Enable arXiv, mock fetch() (NO network!), run search job
    en = await client.patch("research/sources/arxiv", json={"enabled": True})
    assert en.status_code == 200 and en.json()["enabled"] is True

    fake_xml = b"""<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom" xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/">
  <opensearch:totalResults>2</opensearch:totalResults>
  <entry>
    <id>http://arxiv.org/abs/2401.00011v2</id>
    <title>Manual Typed Paper</title>
    <summary>Matches existing manual entry.</summary>
    <author><name>Ada Example</name></author>
    <published>2024-01-01T00:00:00Z</published>
    <updated>2024-01-02T00:00:00Z</updated>
  </entry>
  <entry>
    <id>http://arxiv.org/abs/2401.00022v1</id>
    <title>Verified arXiv Paper</title>
    <summary>Fresh candidate from arXiv.</summary>
    <author><name>Grace Example</name></author>
    <published>2024-01-05T00:00:00Z</published>
    <updated>2024-01-06T00:00:00Z</updated>
  </entry>
</feed>"""

    async def fake_fetch(url: str):
        return fake_xml

    monkeypatch.setattr(arxiv, "fetch", fake_fetch)

    s_start = await client.post(
        "research/search", json={"source": "arxiv", "query": "synthetic", "max": 5}
    )
    assert s_start.status_code == 202, s_start.text
    search_id = s_start.json()["search"]["id"]
    await run_job(client, s_start.json()["run"]["id"])

    # Nothing saved to library yet; last_success_at updated
    libs_before = (await client.get("research/papers")).json()["items"]
    assert len(libs_before) == 1
    assert (await client.get("research/sources")).json()["items"][0]["last_success_at"] is not None

    s_ready = (await client.get(f"research/searches/{search_id}")).json()
    assert s_ready["status"] == "ready"
    assert len(s_ready["candidates"]) == 2
    cand_ids = [c["id"] for c in s_ready["candidates"]]

    # Explicit import: duplicate is skipped (manual stays unverified!), fresh candidate becomes verified
    imp = (
        await client.post(
            "research/papers/from-search",
            json={"search_id": search_id, "candidate_ids": cand_ids},
        )
    ).json()
    assert len(imp["skipped"]) == 1
    assert imp["skipped"][0]["paper_id"] == manual["id"]
    assert (await client.get(f"research/papers/{manual['id']}")).json()["identifiers"] == "unverified"
    assert len(imp["added"]) == 1
    verified = imp["added"][0]
    assert verified["identifiers"] == "verified"
    assert verified["source"] == "arxiv"

    # Editing non-identifier field (read) keeps verified
    p_read = (
        await client.patch(
            f"research/papers/{verified['id']}",
            json={"version": verified["version"], "read": "reading"},
        )
    ).json()
    assert p_read["identifiers"] == "verified"

    # Editing title resets identifiers back to unverified!
    p_title = (
        await client.patch(
            f"research/papers/{verified['id']}",
            json={"version": p_read["version"], "title": "Edited Title"},
        )
    ).json()
    assert p_title["identifiers"] == "unverified"


# ---------------------------------------------------------------------------
# 3. Claims with contradicting quotes only; numbers only from supporting quotes;
#    citation/reference number exclusion; final review freeze; cross-paper delete guard
# ---------------------------------------------------------------------------


async def test_claims_contradicting_only_and_numbers_supporting_only_and_final_freeze(client):
    p1 = await _add_paper(client, title="Primary Paper")
    p2 = await _add_paper(client, title="Replication Paper", authors=["Ben Other"])

    pg1_text = (
        "As shown in Table 2 and prior work [12] (Smith et al., 2024), "
        "the baseline achieved a BLEU score of 28.4 using 7B parameters and 1e-4 lr."
    )
    pg2_text = "Our replication measured 95.0% accuracy, contradicting the earlier claim."
    pg1 = await _paste_passage(client, p1["id"], pg1_text, page=3, section="Results")
    pg2 = await _paste_passage(client, p2["id"], pg2_text, page=5, section="Evaluation")

    rev = (await client.post(f"research/papers/{p1['id']}/reviews", json={})).json()
    assert rev["basis"] == "full_text"

    # 1. Authors' claim with ONLY a contradicting quote (even containing the number 95.0%) ->
    #    MUST have BOTH blockers: missing supporting quote AND number missing from supporting evidence!
    c_con = (
        await client.post(
            "research/claims",
            json={
                "review_id": rev["id"],
                "version": rev["version"],
                "text": "The model achieves 95.0% accuracy.",
                "by": "authors",
                "kind": "result",
                "stance": "contradicted",
                "evidence": [
                    {
                        "passage_id": pg2["id"],
                        "start": 0,
                        "end": len(pg2_text),
                        "relation": "contradicts",
                    }
                ],
            },
        )
    ).json()
    assert c_con["claims"][0]["missing_numbers"] != []
    assert any("supporting quote" in b for b in c_con["blockers"])
    assert any("numbers missing" in b for b in c_con["blockers"])
    # Cross-paper evidence MUST name p2
    assert c_con["claims"][0]["evidence"][0]["paper_id"] == p2["id"]
    assert c_con["claims"][0]["evidence"][0]["paper_title"] == "Replication Paper"
    # Finalize MUST be refused (409 blocked)
    assert (
        await client.post(
            f"research/reviews/{rev['id']}/final", json={"version": c_con["version"]}
        )
    ).status_code == 409

    # Deleting p2 while its passage is cited by p1's review -> 409 in_use!
    r_del_cited = await client.delete(f"research/papers/{p2['id']}")
    assert r_del_cited.status_code == 409
    assert r_del_cited.json()["error"]["code"] == "in_use"
    assert r_del_cited.json()["error"]["details"]["citations"] == 1

    # 2. Test that reference/citation markers ("Table 2", "[12]") cannot justify numbers in
    #    EITHER claims OR results!
    claim_id = c_con["claims"][0]["id"]
    r_ref_claim = (
        await client.patch(
            f"research/claims/{claim_id}",
            json={
                "version": c_con["version"],
                "text": "The system ran 2 epochs across 12 runs.",
                "evidence": [
                    {
                        "passage_id": pg1["id"],
                        "start": 0,
                        "end": pg1_text.index("the baseline"),
                        "relation": "supports",
                    }
                ],
            },
        )
    ).json()
    # "Table 2" and "[12]" are reference/citation markers, NOT result numbers!
    assert r_ref_claim["claims"][0]["missing_numbers"] != [], (
        f"Claim justified numbers from Table 2 / [12] reference markers: {r_ref_claim['claims'][0]}"
    )

    # Also test Result with value=12 citing "prior work [12]" -> MUST be blocked!
    idx_12 = pg1_text.index("prior work [12]")
    r_res_12 = (
        await client.patch(
            f"research/reviews/{rev['id']}",
            json={
                "version": r_ref_claim["version"],
                "results": [
                    {
                        "metric": "Speedup",
                        "value": 12.0,
                        "unit": None,
                        "dataset": "SQuAD",
                        "split": "dev",
                        "evidence": {
                            "passage_id": pg1["id"],
                            "start": idx_12,
                            "end": idx_12 + len("prior work [12]"),
                            "relation": "supports",
                        },
                    }
                ],
            },
        )
    ).json()
    assert any("Result 1" in b for b in r_res_12["blockers"]), (
        f"Result value=12 was wrongly supported by IEEE citation '[12]': {r_res_12['blockers']}"
    )


async def test_valid_supported_review_final_freeze_and_reopen(client):
    p = await _add_paper(client, title="Supported Numbers Paper")
    pg_text = "The 7B model reached a BLEU score of 28.4 with learning rate 1e-4 on WMT dev."
    pg = await _paste_passage(client, p["id"], pg_text, page=2, section="Results")
    rev = (await client.post(f"research/papers/{p['id']}/reviews", json={})).json()

    rev = (
        await client.post(
            "research/claims",
            json={
                "review_id": rev["id"],
                "version": rev["version"],
                "text": "The 7 billion parameter model reached 28.4 BLEU with 0.0001 learning rate.",
                "by": "authors",
                "kind": "result",
                "stance": "supported",
                "evidence": [
                    {"passage_id": pg["id"], "start": 0, "end": len(pg_text), "relation": "supports"}
                ],
            },
        )
    ).json()
    assert rev["claims"][0]["missing_numbers"] == []

    rev = (
        await client.patch(
            f"research/reviews/{rev['id']}",
            json={
                "version": rev["version"],
                "question": "Does the 7B model improve BLEU?",
                "results": [
                    {
                        "metric": "BLEU",
                        "value": 28.4,
                        "unit": "BLEU",
                        "dataset": "WMT",
                        "split": "dev",
                        "evidence": {
                            "passage_id": pg["id"],
                            "start": 0,
                            "end": len(pg_text),
                            "relation": "supports",
                        },
                    }
                ],
            },
        )
    ).json()
    assert rev["blockers"] == []

    # Finalize
    fin = (
        await client.post(
            f"research/reviews/{rev['id']}/final", json={"version": rev["version"]}
        )
    ).json()
    assert fin["status"] == "final"

    # Every write on a final review MUST return 409 final!
    for resp in (
        await client.patch(
            f"research/reviews/{fin['id']}", json={"version": fin["version"], "question": "Edit"}
        ),
        await client.post(
            "research/claims",
            json={
                "review_id": fin["id"],
                "version": fin["version"],
                "text": "Extra",
                "by": "owner",
            },
        ),
        await client.patch(
            f"research/claims/{fin['claims'][0]['id']}",
            json={"version": fin["version"], "text": "Edited"},
        ),
        await client.delete(
            f"research/claims/{fin['claims'][0]['id']}", params={"version": fin["version"]}
        ),
        await client.post(
            f"research/papers/{p['id']}/suggest",
            json={"part": "review", "review_id": fin["id"]},
        ),
    ):
        assert resp.status_code == 409, resp.text
        assert resp.json()["error"]["code"] == "final"

    # Reopen works cleanly
    reopened = (
        await client.post(
            f"research/reviews/{fin['id']}/reopen", json={"version": fin["version"]}
        )
    ).json()
    assert reopened["status"] == "draft"


# ---------------------------------------------------------------------------
# 4. Locked reproduction plans & sandbox checksum / isolation / output rules
# ---------------------------------------------------------------------------


async def test_locked_reproduction_plan_and_sandbox_checksum_and_isolation(client, run_job):
    p = await _add_paper(client, title="Repro Target Paper")

    # Incomplete plan cannot lock -> 409 blocked
    exp = (
        await client.post(
            "research/experiments",
            json={"title": "Replication 1", "hypothesis": "Matches 0.90", "paper_ids": [p["id"]]},
        )
    ).json()
    assert exp["blockers"]
    assert (
        await client.post(
            f"research/experiments/{exp['id']}/lock", json={"version": exp["version"]}
        )
    ).status_code == 409

    # Abandon works with ZERO runs (v4.1 H)
    exp_ab = (
        await client.post(
            "research/experiments",
            json={"title": "Abandoned Plan"},
        )
    ).json()
    ab = await client.post(
        f"research/experiments/{exp_ab['id']}/abandon",
        json={"version": exp_ab["version"], "reason": "Superseded"},
    )
    assert ab.status_code == 200 and ab.json()["status"] == "abandoned"

    # Complete plan and lock
    exp = (
        await client.patch(
            f"research/experiments/{exp['id']}",
            json={
                "version": exp["version"],
                "falsified_by": "Score below 0.85",
                "metric": "accuracy",
                "analysis_plan": "Mean over 3 seeds",
                "success_rule": ">= 0.90",
                "failure_rule": "< 0.85",
                "seeds": [1, 2, 3],
            },
        )
    ).json()
    assert exp["blockers"] == []
    locked = (
        await client.post(
            f"research/experiments/{exp['id']}/lock", json={"version": exp["version"]}
        )
    ).json()
    assert locked["status"] == "locked"
    assert locked["plan_sha256"] and len(locked["plan_sha256"]) == 64

    # Locked plan cannot be edited (409 locked) AND DB trigger rejects SQL update
    r_ed = await client.patch(
        f"research/experiments/{locked['id']}",
        json={"version": locked["version"], "hypothesis": "Changed after lock"},
    )
    assert r_ed.status_code == 409
    assert r_ed.json()["error"]["code"] == "locked"
    with pytest.raises(DBAPIError):
        async with engine.begin() as db:
            await db.execute(
                text("update research.experiments set hypothesis = 'hack' where id = :i"),
                {"i": UUID(locked["id"])},
            )

    # Deviation appends cleanly (append-only)
    locked = (
        await client.post(
            f"research/experiments/{locked['id']}/deviations",
            json={"version": locked["version"], "text": "Used smaller batch for CPU"},
        )
    ).json()
    assert len(locked["deviations"]) == 1

    # Sandbox run with WRONG approved_sha256 (off by 1 trailing space) -> 409 not_approved
    code_ok = (
        'import json\n'
        'print("debug email alice@example.com secret sk-" + "test1234567890abcdef")\n'
        'print(json.dumps({"observations": [{"name": "accuracy", "value": 0.92, "unit": "ratio"}]}))\n'
    )
    wrong_sha = hashlib.sha256((code_ok + " ").encode("utf-8")).hexdigest()
    good_sha = hashlib.sha256(code_ok.encode("utf-8")).hexdigest()
    r_wrong = await client.post(
        f"research/experiments/{locked['id']}/runs/sandbox",
        json={"code": code_ok, "seed": 1, "approved_sha256": wrong_sha},
    )
    assert r_wrong.status_code == 409
    assert r_wrong.json()["error"]["code"] == "not_approved"

    # Sandbox run with EXACT approved_sha256 -> succeeds, masks stdout, parses JSON, outcome=None
    r_q = await client.post(
        f"research/experiments/{locked['id']}/runs/sandbox",
        json={"code": code_ok, "seed": 1, "approved_sha256": good_sha},
    )
    assert r_q.status_code == 202, r_q.text
    exp_run_id = r_q.json()["experiment_run"]["id"]
    core_run_id = r_q.json()["run"]["id"]
    await run_job(client, core_run_id)

    after_run = (await client.get(f"research/experiments/{locked['id']}")).json()
    srun = next(r for r in after_run["runs"] if r["id"] == exp_run_id)
    assert srun["origin"] == "sandbox"
    assert srun["code_sha256"] == good_sha
    assert srun["outcome"] is None
    assert srun["observations"] == [{"name": "accuracy", "value": 0.92, "unit": "ratio"}]
    assert "alice@example.com" not in (srun["stdout"] or "")
    assert "sk-" + "test1234567890abcdef" not in (srun["stdout"] or "")

    # Sandbox run printing NaN in JSON -> fails cleanly, stays in history, retry refused (409 not_approved)
    code_nan = 'print(\'{"observations":[{"name":"acc","value":NaN,"unit":"%"}]}\')\n'
    nan_sha = hashlib.sha256(code_nan.encode("utf-8")).hexdigest()
    r_nan = await client.post(
        f"research/experiments/{locked['id']}/runs/sandbox",
        json={"code": code_nan, "seed": 2, "approved_sha256": nan_sha},
    )
    assert r_nan.status_code == 202
    nan_core_id = r_nan.json()["run"]["id"]
    await run_job(client, nan_core_id, expected="failed")
    r_retry = await client.post(f"runs/{nan_core_id}/retry")
    assert r_retry.status_code == 409
    assert r_retry.json()["error"]["code"] == "not_approved"

    # Sandbox run trying to write a file or connect over network -> blocked by read-only sandbox!
    code_escape = (
        'import json, socket\n'
        'try:\n'
        '    open("escape.txt", "wb").write(b"x")\n'
        '    wrote = 1.0\n'
        'except OSError:\n'
        '    wrote = 0.0\n'
        'try:\n'
        '    s = socket.socket(); s.settimeout(1); s.connect(("127.0.0.1", 5433))\n'
        '    net = 1.0\n'
        'except OSError:\n'
        '    net = 0.0\n'
        'print(json.dumps({"observations": [{"name": "wrote", "value": wrote, "unit": "flag"}, {"name": "net", "value": net, "unit": "flag"}]}))\n'
    )
    esc_sha = hashlib.sha256(code_escape.encode("utf-8")).hexdigest()
    r_esc = await client.post(
        f"research/experiments/{locked['id']}/runs/sandbox",
        json={"code": code_escape, "seed": 3, "approved_sha256": esc_sha},
    )
    assert r_esc.status_code == 202
    await run_job(client, r_esc.json()["run"]["id"])
    after_esc = (await client.get(f"research/experiments/{locked['id']}")).json()
    esc_run = next(r for r in after_esc["runs"] if r["id"] == r_esc.json()["experiment_run"]["id"])
    assert {o["name"]: o["value"] for o in esc_run["observations"]} == {"wrote": 0.0, "net": 0.0}

    # Finish refused before any run has an outcome; allowed after owner sets outcome
    assert (
        await client.post(
            f"research/experiments/{locked['id']}/finish",
            json={"version": locked["version"], "finding": "Too early"},
        )
    ).status_code == 409
    assert (
        await client.patch(
            f"research/runs/{exp_run_id}",
            json={"outcome": "success", "note": "Matched baseline"},
        )
    ).status_code == 200
    fin = (
        await client.post(
            f"research/experiments/{locked['id']}/finish",
            json={"version": locked["version"], "finding": "Reproduced 0.92 accuracy."},
        )
    ).json()
    assert fin["status"] == "finished"
    assert fin["plan_sha256"] == locked["plan_sha256"]


# ---------------------------------------------------------------------------
# 5. Private notes, annotations, and run notes/code/stdout stay private everywhere
# ---------------------------------------------------------------------------


async def test_private_notes_annotations_and_run_details_stay_out(client, run_job, monkeypatch):
    p = await _add_paper(client, title="Privacy Audit Paper")
    pg_text = "Public manuscript sentence reporting 42 ms latency."
    pg = await _paste_passage(client, p["id"], pg_text)

    s_note_title = "PRISM_PRIV_NOTE_TITLE_811"
    s_note_body = "PRISM_PRIV_NOTE_BODY_812"
    s_annot = "PRISM_PRIV_ANNOT_813"
    s_run_note = "PRISM_PRIV_RUN_NOTE_814"
    s_code = "PRISM_PRIV_CODE_815"
    s_stdout = "PRISM_PRIV_STDOUT_816"

    await client.post(
        "research/notes",
        json={"title": s_note_title, "text": s_note_body, "paper_ids": [p["id"]]},
    )
    await client.post(
        "research/annotations",
        json={
            "passage_id": pg["id"],
            "start": 0,
            "end": 17,
            "note": s_annot,
            "colour": "yellow",
        },
    )

    rev = (await client.post(f"research/papers/{p['id']}/reviews", json={})).json()
    rev = (
        await client.post(
            "research/claims",
            json={
                "review_id": rev["id"],
                "version": rev["version"],
                "text": "Latency is 42 ms.",
                "by": "authors",
                "evidence": [
                    {"passage_id": pg["id"], "start": 0, "end": len(pg_text), "relation": "supports"}
                ],
            },
        )
    ).json()
    fin_rev = (
        await client.post(
            f"research/reviews/{rev['id']}/final", json={"version": rev["version"]}
        )
    ).json()

    exp = (
        await client.post(
            "research/experiments",
            json={
                "title": "Privacy Lab Plan",
                "hypothesis": "H",
                "falsified_by": "F",
                "metric": "ms",
                "analysis_plan": "Mean",
                "success_rule": "<50",
                "failure_rule": ">=50",
                "paper_ids": [p["id"]],
            },
        )
    ).json()
    exp = (
        await client.post(
            f"research/experiments/{exp['id']}/lock", json={"version": exp["version"]}
        )
    ).json()
    code = f'# {s_code}\nimport json\nprint("{s_stdout}")\nprint(json.dumps({{"observations":[{{"name":"ms","value":42,"unit":"ms"}}]}}))\n'
    sha = hashlib.sha256(code.encode()).hexdigest()
    r_sb = await client.post(
        f"research/experiments/{exp['id']}/runs/sandbox",
        json={"code": code, "seed": 1, "approved_sha256": sha},
    )
    await run_job(client, r_sb.json()["run"]["id"])
    await client.patch(
        f"research/runs/{r_sb.json()['experiment_run']['id']}",
        json={"outcome": "success", "note": s_run_note},
    )

    # Exports (bibtex, csv, md)
    export_bodies = {}
    for fmt in ("bibtex", "csv", "md"):
        art = (
            await client.post("research/exports", json={"paper_ids": [p["id"]], "format": fmt})
        ).json()
        export_bodies[f"export_{fmt}"] = (
            await client.get(f"artifacts/{art['id']}/content")
        ).text

    # Shares (review & experiment plan)
    sh_rev = (
        await client.post(
            f"research/reviews/{fin_rev['id']}/share",
            json={"to": "radar", "note": "Review share"},
        )
    ).json()
    sh_exp = (
        await client.post(
            f"research/experiments/{exp['id']}/share",
            json={"to": "forge", "note": "Plan share"},
        )
    ).json()
    sh_rev_body = (await client.get(f"artifacts/{sh_rev['artifact_ids'][0]}/content")).text
    sh_exp_body = (await client.get(f"artifacts/{sh_exp['artifact_ids'][0]}/content")).text

    # Chat contexts
    async with engine.connect() as db:
        ctx_paper = json.dumps(await prism_output.paper_context(UUID(p["id"]), db), default=str)
        ctx_rev = json.dumps(await prism_output.review_context(UUID(fin_rev["id"]), db), default=str)
        ctx_plan = json.dumps(await prism_output.plan_context(UUID(exp["id"]), db), default=str)

    # Activity & Search
    act = json.dumps((await client.get("activity")).json())
    srch = json.dumps((await client.get("search", params={"q": "PRISM_PRIV_"})).json())

    # Non-mock suggestion prompt payload (on a fresh draft review)
    rev2 = (await client.post(f"research/papers/{p['id']}/reviews", json={})).json()
    captured = {}

    async def fake_ask(job, slug, system, data, parse_fn, **kwargs):
        captured["payload"] = json.dumps(data, default=str)
        return parse_fn(
            {
                "items": [
                    {
                        "field": "question",
                        "value": "Does it achieve 42 ms latency?",
                        "reason": "From passage",
                    }
                ]
            }
        )

    monkeypatch.setattr(prism_suggest.assist, "ask", fake_ask)
    sg = await client.post(
        f"research/papers/{p['id']}/suggest",
        json={"part": "review", "review_id": rev2["id"]},
    )
    assert sg.status_code == 202
    async with engine.begin() as db:
        await db.execute(
            text("update core.runs set is_mock = false where id = :r"),
            {"r": UUID(sg.json()["run"]["id"])},
        )
    await run_job(client, sg.json()["run"]["id"])

    surfaces = export_bodies | {
        "share_review": sh_rev_body,
        "share_plan": sh_exp_body,
        "ctx_paper": ctx_paper,
        "ctx_rev": ctx_rev,
        "ctx_plan": ctx_plan,
        "activity": act,
        "search": srch,
        "suggest_prompt": captured["payload"],
    }
    sentinels = (s_note_title, s_note_body, s_annot, s_run_note, s_code, s_stdout)
    for name, body in surfaces.items():
        for s in sentinels:
            assert s not in body, f"Private sentinel {s} leaked in {name}"


# ---------------------------------------------------------------------------
# 6. Merges and undo (unmerge)
# ---------------------------------------------------------------------------


async def test_merge_and_unmerge_preserves_passages_reviews_identifiers_and_links(client):
    article = await _add_paper(
        client,
        title="Published Article",
        authors=["Clara Example"],
        kind="article",
        doi="10.1234/merge.art",
    )
    preprint = await _add_paper(
        client,
        title="Earlier Preprint",
        authors=["Clara Example"],
        kind="preprint",
        arxiv_id="2402.00123v1",
        allow_similar=True,
    )
    pg_a = await _paste_passage(client, article["id"], "Article passage text.")
    pg_b = await _paste_passage(client, preprint["id"], "Preprint passage text.")

    rev_a = (await client.post(f"research/papers/{article['id']}/reviews", json={})).json()
    rev_b = (await client.post(f"research/papers/{preprint['id']}/reviews", json={})).json()

    col = (await client.post("research/collections", json={"name": "Merge Group"})).json()
    await client.put(
        f"research/collections/{col['id']}/papers", json={"paper_ids": [preprint["id"]]}
    )
    note = (
        await client.post(
            "research/notes",
            json={"title": "Preprint Note", "text": "Private note", "paper_ids": [preprint["id"]]},
        )
    ).json()

    # Merge preprint into article
    merged = (
        await client.post(
            f"research/papers/{article['id']}/merge", json={"other_id": preprint["id"]}
        )
    ).json()
    assert merged["reviews"] == 2
    merged_versions = [v for v in merged["versions"] if v["merged_from"] is not None]
    assert merged_versions
    assert merged_versions[0]["merged_from"]["title"] == "Earlier Preprint"

    # Merged preprint answers 404 directly, its arXiv ID still triggers duplicate -> article
    assert (await client.get(f"research/papers/{preprint['id']}")).status_code == 404
    r_dup = await client.post(
        "research/papers", json={"title": "Dup Check", "arxiv_id": "2402.00123v2"}
    )
    assert r_dup.status_code == 409
    assert r_dup.json()["error"]["details"]["id"] == article["id"]

    # Both versions' passages are readable on the merged paper
    p_a = (
        await client.get(
            f"research/papers/{article['id']}/passages",
            params={"version_id": pg_a["version_id"]},
        )
    ).json()["items"]
    p_b = (
        await client.get(
            f"research/papers/{article['id']}/passages",
            params={"version_id": pg_b["version_id"]},
        )
    ).json()["items"]
    assert p_a[0]["text"] == "Article passage text."
    assert p_b[0]["text"] == "Preprint passage text."

    # Collection & note point to article while merged
    cols_m = (await client.get("research/collections")).json()["items"]
    assert article["id"] in cols_m[0]["paper_ids"]
    notes_m = (await client.get("research/notes")).json()["items"]
    assert article["id"] in notes_m[0]["paper_ids"]

    # Deleting article while preprint is merged -> 409 in_use (merged: 1)
    r_del = await client.delete(f"research/papers/{article['id']}")
    assert r_del.status_code == 409
    assert r_del.json()["error"]["details"]["merged"] == 1

    # Unmerging article's OWN version -> 409 not_merged
    own_vid = next(v["id"] for v in merged["versions"] if v["merged_from"] is None)
    r_nm = await client.post(
        f"research/papers/{article['id']}/unmerge", json={"version_id": own_vid}
    )
    assert r_nm.status_code == 409
    assert r_nm.json()["error"]["code"] == "not_merged"

    # Unmerge preprint version -> preprint restored with its identifier, passages, review, collection & note
    unmerged = (
        await client.post(
            f"research/papers/{article['id']}/unmerge",
            json={"version_id": merged_versions[0]["id"]},
        )
    ).json()
    assert unmerged["reviews"] == 1
    assert all(v["merged_from"] is None for v in unmerged["versions"])

    restored = (await client.get(f"research/papers/{preprint['id']}")).json()
    assert restored["arxiv_id"] == "2402.00123v1"
    assert restored["reviews"] == 1
    assert (await client.get(f"research/reviews/{rev_a['id']}")).status_code == 200
    assert (await client.get(f"research/reviews/{rev_b['id']}")).status_code == 200
    cols_u = (await client.get("research/collections")).json()["items"]
    assert preprint["id"] in cols_u[0]["paper_ids"]
    notes_u = (await client.get("research/notes")).json()["items"]
    assert preprint["id"] in notes_u[0]["paper_ids"] and notes_u[0]["id"] == note["id"]


# ---------------------------------------------------------------------------
# 7. Triage (novelty checked, score without reason 422, based_on) & Compare
# ---------------------------------------------------------------------------


async def test_triage_rules_and_review_comparison(client):
    p1 = await _add_paper(client, title="Compare Paper One", authors=["Eve Example"])
    p2 = await _add_paper(client, title="Compare Paper Two", authors=["Frank Example"])
    pg1 = await _paste_passage(client, p1["id"], "Accuracy reached 88.0% on MNIST test.")
    pg2 = await _paste_passage(client, p2["id"], "Accuracy reached 91.0% on CIFAR test.")

    # Score without reason -> 422
    r_bad = await client.put(
        f"research/papers/{p1['id']}/triage",
        json={
            "relevance": {"score": 3, "reason": ""},
            "rigor": {"score": 2, "reason": "Solid"},
            "novelty": {"score": 2, "reason": "New"},
            "reproducible": {"score": 2, "reason": "Code shared"},
            "checked": [p2["id"]],
        },
    )
    assert r_bad.status_code == 422

    # Novelty without checked[] -> novelty.score forced null & total null
    r_noch = await client.put(
        f"research/papers/{p1['id']}/triage",
        json={
            "relevance": {"score": 3, "reason": "Direct fit"},
            "rigor": {"score": 2, "reason": "Solid"},
            "novelty": {"score": 2, "reason": "Claims new method"},
            "reproducible": {"score": 2, "reason": "Code shared"},
            "checked": [],
        },
    )
    assert r_noch.status_code == 200
    assert r_noch.json()["novelty"]["score"] is None
    assert r_noch.json()["total"] is None
    assert r_noch.json()["based_on"] == "full_text"

    # Novelty with checked=[p2] -> total computed (9)
    r_ok = await client.put(
        f"research/papers/{p1['id']}/triage",
        json={
            "relevance": {"score": 3, "reason": "Direct fit"},
            "rigor": {"score": 2, "reason": "Solid"},
            "novelty": {"score": 2, "reason": "Compared with p2"},
            "reproducible": {"score": 2, "reason": "Code shared"},
            "checked": [p2["id"]],
        },
    )
    assert r_ok.status_code == 200
    assert r_ok.json()["novelty"]["score"] == 2
    assert r_ok.json()["total"] == 9

    # Compare two reviews on DIFFERENT datasets -> comparable: False
    rev1 = (await client.post(f"research/papers/{p1['id']}/reviews", json={})).json()
    rev1 = (
        await client.patch(
            f"research/reviews/{rev1['id']}",
            json={
                "version": rev1["version"],
                "question": "Q1",
                "results": [
                    {
                        "metric": "Accuracy",
                        "value": 88.0,
                        "unit": "%",
                        "dataset": "MNIST",
                        "split": "test",
                        "evidence": {
                            "passage_id": pg1["id"],
                            "start": 0,
                            "end": len(pg1["text"]),
                            "relation": "supports",
                        },
                    }
                ],
            },
        )
    ).json()
    rev2 = (await client.post(f"research/papers/{p2['id']}/reviews", json={})).json()
    rev2 = (
        await client.patch(
            f"research/reviews/{rev2['id']}",
            json={
                "version": rev2["version"],
                "question": "Q2",
                "results": [
                    {
                        "metric": "accuracy",
                        "value": 91.0,
                        "unit": "%",
                        "dataset": "CIFAR",
                        "split": "test",
                        "evidence": {
                            "passage_id": pg2["id"],
                            "start": 0,
                            "end": len(pg2["text"]),
                            "relation": "supports",
                        },
                    }
                ],
            },
        )
    ).json()

    cmp = (
        await client.get("research/compare", params={"review_ids": f"{rev1['id']},{rev2['id']}"})
    ).json()
    assert len(cmp["columns"]) == 2
    assert cmp["columns"][0]["status"] == "draft"
    assert len(cmp["metrics"]) == 1
    assert cmp["metrics"][0]["comparable"] is False
    assert any("dataset" in w.lower() for w in cmp["metrics"][0]["why_not"])
