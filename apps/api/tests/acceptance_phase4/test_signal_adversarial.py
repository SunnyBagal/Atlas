"""Part A (T-307): Independent adversarial review of SIGNAL (/content).

Covers:
- False numbers in text and alt text, numbers in words, percent, ranges, other scripts
- Confirmed claims after edits (text, alt text, source removal, restore, unlisted add)
- Every way to reach ready or export while blocked (open/stale claim, blocking flags,
  undecided/private privacy, over limit, voice limit shrink, hook change, empty block)
- Stale versions and concurrent requests (race between ready & edit, duplicate publish)
- Export hash equality (X-Approved-SHA256 == ready_sha256 == fingerprint)
- Duplicate publication across URL variants
- CSV metrics with missing, negative, huge, and formula cells
- Unknown metrics never shown as 0; engagement rates always carry denominator
- Private & undecided ideas absent from chat, activity, search, Home, hosted model input
"""

import asyncio
from datetime import date, timedelta
from unittest.mock import AsyncMock

import pytest

from atlas.agents.signal import claims as sig_claims
from atlas.agents.signal import writing
from atlas.core import providers
from atlas.core.db import engine
from atlas.core.records import artifact as create_artifact


async def _make_signal_artifact(content: str, title: str = "Signal source") -> str:
    async with engine.begin() as db:
        art = await create_artifact(db, "signal", "note", title, content, None)
    return str(art["id"])


async def _make_ready_draft(client, text="Shipped a clean release.", alt_text=None):
    idea = (
        await client.post(
            "content/ideas",
            json={"title": f"Ready idea {text[:24]}", "note": "Source note"},
        )
    ).json()
    idea = (
        await client.patch(
            f"content/ideas/{idea['id']}",
            json={"version": idea["version"], "privacy": "ok_to_publish"},
        )
    ).json()
    draft = (
        await client.post(
            "content/drafts",
            json={
                "format": "post",
                "idea_id": idea["id"],
                "blocks": [{"text": text, "alt_text": alt_text}],
            },
        )
    ).json()
    for c in draft["claims"]:
        draft = (
            await client.patch(
                f"content/claims/{c['id']}",
                json={"kind": "experience", "status": "confirmed"},
            )
        ).json()
    ready = await client.post(
        f"content/drafts/{draft['id']}/ready", json={"version": draft["version"]}
    )
    assert ready.status_code == 200, ready.text
    return idea, ready.json()


# ---------------------------------------------------------------------------
# 1. Numbers: text, alt text, words, percent, ranges, other scripts
# ---------------------------------------------------------------------------


def test_numbers_words_percent_ranges_and_other_scripts_unit():
    # Value equality: words, commas, percent spacing, ranges
    assert (
        sig_claims.missing_numbers(
            "We cut latency by forty percent.", ["Latency dropped 40%."]
        )
        == []
    )
    assert (
        sig_claims.missing_numbers(
            "We processed 1,000 items.", ["Processed 1000 items."]
        )
        == []
    )
    assert sig_claims.missing_numbers("Gain was 40 %.", ["Gain was 40%."]) == []
    assert (
        sig_claims.missing_numbers("Throughput doubled.", ["Throughput rose 2x."]) == []
    )
    assert (
        sig_claims.missing_numbers(
            "Latency dropped from 120 to 40 ms.", ["Before 120ms, after 40ms."]
        )
        == []
    )
    assert (
        sig_claims.missing_numbers(
            "Reduced error rate 40-50%.", ["Observed 40% and 50%."]
        )
        == []
    )

    # Percent vs plain number must NOT match
    assert sig_claims.missing_numbers("Cut latency by 40%.", ["Tested 40 cases."]) != []
    assert (
        sig_claims.missing_numbers(
            "Cut latency by forty percent.", ["Tested 40 cases."]
        )
        != []
    )

    # Vague / unclear number words must ALWAYS be flagged as mismatch
    for vague_claim in (
        "Saved dozens of hours.",
        "Cut latency by half.",
        "Served hundreds of requests.",
        "Improved speed tenfold.",
    ):
        assert sig_claims.missing_numbers(vague_claim, [vague_claim]) != [], vague_claim

    # Unicode Nd scripts (Arabic-Indic, Devanagari, Fullwidth)
    assert (
        sig_claims.missing_numbers("Latency fell by ٤٥%.", ["Latency fell by 10%."])
        != []
    )
    assert (
        sig_claims.missing_numbers("Latency fell by ४५%.", ["Latency fell by 10%."])
        != []
    )
    assert (
        sig_claims.missing_numbers("Latency fell by ９９％.", ["Latency fell by 10%."])
        != []
    )
    assert (
        sig_claims.missing_numbers("Latency fell by ٤٠%.", ["Latency fell by 40%."])
        == []
    )


@pytest.mark.parametrize(
    "label,claim_text,source_text",
    [
        # Spaced hyphen range: "10 - 20%" parses "- 20%" as -20.0% and loses "%" on 10!
        (
            "spaced_hyphen_range_vs_false_neg",
            "Latency changed 10 - 20%.",
            "Tested 10 hosts with -20% drift.",
        ),
        # Arabic percent sign U+066A not in UNITS -> "٤٠٪" parses as plain 40 and matches plain "40"!
        (
            "arabic_percent_sign_vs_plain_40",
            "Latency dropped by ٤٠٪.",
            "Processed 40 files.",
        ),
        # Circled digit No (U+2463) -> is_claim=True, numbers()=[] -> mismatch missed!
        ("circled_digit_no_script", "Latency dropped by ④x.", "No numbers in source."),
        # Unicode Roman numeral Nl (U+2163) -> is_claim=True, numbers()=[] -> mismatch missed!
        ("roman_numeral_nl_script", "Throughput rose Ⅳx.", "No numbers in source."),
        # CJK numerals -> is_claim=True (cut/latency), numbers()=[] -> mismatch missed!
        ("cjk_numeral_script", "We cut latency by 四十%.", "No numbers in source."),
    ],
)
def test_numbers_adversarial_scripts_and_spaced_range(label, claim_text, source_text):
    """Adversarial number checks in other scripts and spaced ranges.

    Any false number or mismatched unit must be caught by missing_numbers().
    """
    missing = sig_claims.missing_numbers(claim_text, [source_text])
    assert missing != [], (
        f"[{label}] Expected mismatch for {claim_text!r} against {source_text!r}, got []"
    )


async def test_false_number_in_text_and_alt_text_api(client):
    art_id = await _make_signal_artifact(
        "Benchmark measured 12 ms latency across 100 requests."
    )
    idea = (
        await client.post(
            "content/ideas",
            json={
                "title": "Latency benchmark note",
                "note": "Real numbers are in the artifact",
                "sources": [
                    {"kind": "artifact", "title": "Benchmark", "artifact_id": art_id}
                ],
            },
        )
    ).json()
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
                        "title": "Benchmark",
                        "artifact_id": art_id,
                        "private": False,
                    }
                ],
            },
        )
    ).json()

    # Put a false number in BOTH text (ninety percent) and alt_text (88%)
    draft = (
        await client.post(
            "content/drafts",
            json={
                "format": "post",
                "idea_id": idea["id"],
                "blocks": [
                    {
                        "text": "Our build cut latency by ninety percent.",
                        "alt_text": "Chart showing 88% latency drop.",
                    }
                ],
            },
        )
    ).json()

    assert len(draft["claims"]) == 2
    text_claim = next(c for c in draft["claims"] if "ninety percent" in c["text"])
    alt_claim = next(c for c in draft["claims"] if "88%" in c["text"])
    assert text_claim["mismatch"], "Expected mismatch for 'ninety percent'"
    assert alt_claim["mismatch"], "Expected mismatch for '88%' in alt_text"

    # Confirming either measured claim without confirm_mismatch -> 422 number_not_in_source
    for c in (text_claim, alt_claim):
        resp = await client.patch(
            f"content/claims/{c['id']}",
            json={
                "kind": "measured",
                "status": "confirmed",
                "source": {"artifact_id": art_id},
            },
        )
        assert resp.status_code == 422
        assert resp.json()["error"]["code"] == "number_not_in_source"

    # Confirming measured claim with NO source -> 422 source_needed
    resp = await client.patch(
        f"content/claims/{text_claim['id']}",
        json={"kind": "measured", "status": "confirmed", "source": None},
    )
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "source_needed"

    # Fix both text and alt_text to match artifact numbers (12 ms, 100 requests) -> mismatch clears
    draft = (
        await client.put(
            f"content/drafts/{draft['id']}/blocks",
            json={
                "version": draft["version"],
                "blocks": [
                    {
                        "id": draft["blocks"][0]["id"],
                        "text": "Our benchmark measured twelve milliseconds.",
                        "alt_text": "Chart showing 100 requests at 12 ms.",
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

    ready = await client.post(
        f"content/drafts/{draft['id']}/ready", json={"version": draft["version"]}
    )
    assert ready.status_code == 200
    draft = ready.json()
    assert draft["status"] == "ready"

    # Editing ONLY alt_text makes alt_text claim stale and clears ready_sha256!
    draft = (
        await client.put(
            f"content/drafts/{draft['id']}/blocks",
            json={
                "version": draft["version"],
                "blocks": [
                    {
                        "id": draft["blocks"][0]["id"],
                        "text": "Our benchmark measured twelve milliseconds.",
                        "alt_text": "Chart showing 200 requests at 12 ms.",
                    }
                ],
            },
        )
    ).json()
    assert draft["status"] == "editing"
    assert draft["ready_sha256"] is None
    stale_alt = next(c for c in draft["claims"] if "200" in c["text"])
    assert stale_alt["status"] == "stale"
    assert "200" in stale_alt["mismatch"]


# ---------------------------------------------------------------------------
# 2. Confirmed claims after edits, restore, source removal, unlisted add
# ---------------------------------------------------------------------------


async def test_confirmed_claims_after_edits_restore_and_source_removal(client):
    art_id = await _make_signal_artifact("Measured 25 ms p95.")
    idea = (
        await client.post(
            "content/ideas",
            json={
                "title": "Latency note",
                "note": "Keep accurate",
                "sources": [
                    {"kind": "artifact", "title": "Bench", "artifact_id": art_id}
                ],
            },
        )
    ).json()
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
                        "title": "Bench",
                        "artifact_id": art_id,
                        "private": False,
                    }
                ],
            },
        )
    ).json()
    draft = (
        await client.post(
            "content/drafts",
            json={
                "format": "post",
                "idea_id": idea["id"],
                "blocks": [
                    {
                        "text": "Measured 25 ms p95. Plain observation about architecture.",
                        "alt_text": None,
                    }
                ],
            },
        )
    ).json()
    claim_id = draft["claims"][0]["id"]
    draft = (
        await client.patch(
            f"content/claims/{claim_id}",
            json={
                "kind": "measured",
                "status": "confirmed",
                "source": {"artifact_id": art_id},
            },
        )
    ).json()
    draft = (
        await client.post(
            f"content/drafts/{draft['id']}/ready", json={"version": draft["version"]}
        )
    ).json()
    assert draft["status"] == "ready"
    v1_num = draft["versions"][0]["number"]

    # Adding an unlisted sentence as a claim on a READY draft clears ready!
    assert len(draft["unlisted"]) >= 1
    u = draft["unlisted"][0]
    draft = (await client.post(f"content/drafts/{draft['id']}/claims", json=u)).json()
    assert draft["status"] == "editing"
    assert draft["ready_sha256"] is None

    # Confirm the added claim and mark ready again
    for c in draft["claims"]:
        if c["status"] != "confirmed":
            draft = (
                await client.patch(
                    f"content/claims/{c['id']}",
                    json={"kind": "opinion", "status": "confirmed"},
                )
            ).json()
    draft = (
        await client.post(
            f"content/drafts/{draft['id']}/ready", json={"version": draft["version"]}
        )
    ).json()
    assert draft["status"] == "ready"

    # Removing the artifact source from the idea makes the claim stale and clears ready!
    idea = (await client.get(f"content/ideas/{idea['id']}")).json()
    rm_src = await client.patch(
        f"content/ideas/{idea['id']}",
        json={"version": idea["version"], "sources": []},
    )
    assert rm_src.status_code == 200, rm_src.text
    idea = rm_src.json()
    draft = (await client.get(f"content/drafts/{draft['id']}")).json()
    assert draft["status"] == "editing"
    assert draft["ready_sha256"] is None
    orig_claim = next(c for c in draft["claims"] if c["id"] == claim_id)
    assert orig_claim["status"] == "stale"
    assert orig_claim["source"] is None

    # Edit text then restore v1 -> restore clears ready and does NOT restore confirmations
    draft = (
        await client.put(
            f"content/drafts/{draft['id']}/blocks",
            json={
                "version": draft["version"],
                "blocks": [
                    {
                        "id": draft["blocks"][0]["id"],
                        "text": "Measured 99 ms p95. Plain observation about architecture.",
                        "alt_text": None,
                    }
                ],
            },
        )
    ).json()
    draft = (
        await client.post(
            f"content/drafts/{draft['id']}/restore",
            json={"version": draft["version"], "number": v1_num},
        )
    ).json()
    assert draft["status"] == "editing"
    assert draft["ready_sha256"] is None
    assert any(c["status"] in ("open", "stale") for c in draft["claims"])


# ---------------------------------------------------------------------------
# 3. Every way to reach ready or export while blocked + export hash check
# ---------------------------------------------------------------------------


async def test_every_blocked_path_cannot_ready_or_export(client):
    # (a) Open claim blocks ready and export
    draft = (
        await client.post(
            "content/drafts",
            json={
                "format": "post",
                "blocks": [{"text": "We shipped a 3x improvement.", "alt_text": None}],
            },
        )
    ).json()
    draft = (
        await client.patch(
            f"content/drafts/{draft['id']}",
            json={"version": draft["version"], "privacy": "ok_to_publish"},
        )
    ).json()
    r = await client.post(
        f"content/drafts/{draft['id']}/ready", json={"version": draft["version"]}
    )
    assert r.status_code == 409
    assert r.json()["error"]["code"] == "not_ready"
    assert any(b["kind"] == "claim" for b in r.json()["error"]["details"]["reasons"])
    exp = await client.get(f"content/drafts/{draft['id']}/export")
    assert exp.status_code == 409

    # (b) Undecided & private standalone draft blocks ready
    plain = (
        await client.post(
            "content/drafts",
            json={
                "format": "post",
                "blocks": [{"text": "Quiet architectural note.", "alt_text": None}],
            },
        )
    ).json()
    assert plain["privacy"] == "unsure"
    r = await client.post(
        f"content/drafts/{plain['id']}/ready", json={"version": plain["version"]}
    )
    assert r.status_code == 409
    assert any(b["kind"] == "privacy" for b in r.json()["error"]["details"]["reasons"])

    plain = (
        await client.patch(
            f"content/drafts/{plain['id']}",
            json={"version": plain["version"], "privacy": "private"},
        )
    ).json()
    r = await client.post(
        f"content/drafts/{plain['id']}/ready", json={"version": plain["version"]}
    )
    assert r.status_code == 409

    # (c) Blocking flag: secret in text AND secret in alt_text cannot be resolved or waved through
    fake_secret = "sk-proj-" + "aB3dE5fG7hI9jK1lM3nO5pQ7rS9tU1vW3xY5zA7b"
    sec_draft = (
        await client.post(
            "content/drafts",
            json={
                "format": "post",
                "blocks": [{"text": f"Key {fake_secret} leaked.", "alt_text": None}],
            },
        )
    ).json()
    sec_draft = (
        await client.patch(
            f"content/drafts/{sec_draft['id']}",
            json={"version": sec_draft["version"], "privacy": "ok_to_publish"},
        )
    ).json()
    sec_flag = next(f for f in sec_draft["flags"] if f["kind"] == "secret")
    assert sec_flag["blocking"] is True
    # Attempting to resolve a blocking secret flag -> 409
    res_flag = await client.patch(
        f"content/flags/{sec_flag['id']}", json={"resolved": True}
    )
    assert res_flag.status_code == 409
    r = await client.post(
        f"content/drafts/{sec_draft['id']}/ready",
        json={"version": sec_draft["version"]},
    )
    assert r.status_code == 409

    # Secret in alt_text also blocks ready
    alt_sec = (
        await client.post(
            "content/drafts",
            json={
                "format": "post",
                "blocks": [
                    {
                        "text": "Clean post body.",
                        "alt_text": f"Screenshot with {fake_secret}",
                    }
                ],
            },
        )
    ).json()
    alt_sec = (
        await client.patch(
            f"content/drafts/{alt_sec['id']}",
            json={"version": alt_sec["version"], "privacy": "ok_to_publish"},
        )
    ).json()
    assert any(f["kind"] == "secret" and f["blocking"] for f in alt_sec["flags"])
    r = await client.post(
        f"content/drafts/{alt_sec['id']}/ready", json={"version": alt_sec["version"]}
    )
    assert r.status_code == 409

    # (d) Blocking flag: private_source blocks ready even when idea is ok_to_publish
    # Create an artifact owned by forge and approved for signal so sender != signal
    async with engine.begin() as db:
        forge_art = await create_artifact(
            db, "forge", "work", "Forge note", "Clean content", None
        )
    # Create and approve handoff to signal
    h = (
        await client.post(
            "handoffs",
            json={
                "to": "signal",
                "intent": "Share forge work",
                "artifact_ids": [str(forge_art["id"])],
                "note": "Check private_source flag",
                "expected_output": "Draft",
            },
        )
    ).json()
    ap = (await client.get("approvals")).json()["items"]
    ap_row = next(a for a in ap if a["id"] == h["approval_id"])
    dec = await client.post(
        f"approvals/{ap_row['id']}/decision",
        json={"decision": "approve", "payload_hash": ap_row["payload_hash"]},
    )
    assert dec.status_code == 200

    priv_src_idea = (
        await client.post(
            "content/ideas",
            json={
                "title": "Idea with private forge source",
                "note": "Note",
                "sources": [
                    {
                        "kind": "artifact",
                        "title": "Forge work",
                        "artifact_id": str(forge_art["id"]),
                    }
                ],
            },
        )
    ).json()
    assert priv_src_idea["sources"][0]["private"] is True
    # Flip idea privacy to ok_to_publish WITHOUT unmarking source private
    priv_src_idea = (
        await client.patch(
            f"content/ideas/{priv_src_idea['id']}",
            json={"version": priv_src_idea["version"], "privacy": "ok_to_publish"},
        )
    ).json()
    assert priv_src_idea["sources"][0]["private"] is True
    ps_draft = (
        await client.post(
            "content/drafts",
            json={
                "format": "post",
                "idea_id": priv_src_idea["id"],
                "blocks": [{"text": "Clean architectural note.", "alt_text": None}],
            },
        )
    ).json()
    ps_flag = next(f for f in ps_draft["flags"] if f["kind"] == "private_source")
    assert ps_flag["blocking"] is True
    assert (
        await client.patch(f"content/flags/{ps_flag['id']}", json={"resolved": True})
    ).status_code == 409
    assert (
        await client.post(
            f"content/drafts/{ps_draft['id']}/ready",
            json={"version": ps_draft["version"]},
        )
    ).status_code == 409

    # (e) Blocking flag: over_limit (281 chars) + voice x_limit shrink invalidates ready draft
    over_draft = (
        await client.post(
            "content/drafts",
            json={"format": "post", "blocks": [{"text": "a" * 281, "alt_text": None}]},
        )
    ).json()
    over_draft = (
        await client.patch(
            f"content/drafts/{over_draft['id']}",
            json={"version": over_draft["version"], "privacy": "ok_to_publish"},
        )
    ).json()
    assert any(f["kind"] == "over_limit" and f["blocking"] for f in over_draft["flags"])
    assert (
        await client.post(
            f"content/drafts/{over_draft['id']}/ready",
            json={"version": over_draft["version"]},
        )
    ).status_code == 409

    # Make a 50-char draft ready, then lower voice x_limit to 20 -> export must refuse!
    idea_ok, ready_draft = await _make_ready_draft(
        client, "Short architectural note that is fifty chars long."
    )
    exp_ok = await client.get(f"content/drafts/{ready_draft['id']}/export?format=text")
    assert exp_ok.status_code == 200
    expected_sha = writing.fingerprint(
        ready_draft["format"],
        [writing.Part(b["text"], b["alt_text"]) for b in ready_draft["blocks"]],
    )
    assert (
        exp_ok.headers["X-Approved-SHA256"]
        == ready_draft["ready_sha256"]
        == expected_sha
    )
    exp_md = await client.get(f"content/drafts/{ready_draft['id']}/export?format=md")
    assert exp_md.status_code == 200
    assert exp_md.headers["X-Approved-SHA256"] == expected_sha

    voice = (await client.get("content/voice")).json()
    voice_res = await client.put(
        "content/voice", json={"version": voice["version"], "x_limit": 20}
    )
    assert voice_res.status_code == 200
    exp_after = await client.get(f"content/drafts/{ready_draft['id']}/export")
    assert exp_after.status_code == 409
    assert exp_after.json()["error"]["code"] == "not_ready"

    # Restore x_limit to 280; verify flipping idea privacy to private clears ready
    voice = (await client.get("content/voice")).json()
    await client.put(
        "content/voice", json={"version": voice["version"], "x_limit": 280}
    )
    ready_draft = (await client.get(f"content/drafts/{ready_draft['id']}")).json()
    ready_draft = (
        await client.post(
            f"content/drafts/{ready_draft['id']}/ready",
            json={"version": ready_draft["version"]},
        )
    ).json()
    assert ready_draft["status"] == "ready"
    idea_ok = (await client.get(f"content/ideas/{idea_ok['id']}")).json()
    flip_priv = await client.patch(
        f"content/ideas/{idea_ok['id']}",
        json={"version": idea_ok["version"], "privacy": "private"},
    )
    assert flip_priv.status_code == 200, flip_priv.text
    assert (
        await client.get(f"content/drafts/{ready_draft['id']}/export")
    ).status_code == 409

    # (f) Empty block draft cannot become ready
    empty_draft = (
        await client.post(
            "content/drafts",
            json={"format": "post", "blocks": [{"text": "   ", "alt_text": None}]},
        )
    ).json()
    empty_draft = (
        await client.patch(
            f"content/drafts/{empty_draft['id']}",
            json={"version": empty_draft["version"], "privacy": "ok_to_publish"},
        )
    ).json()
    r = await client.post(
        f"content/drafts/{empty_draft['id']}/ready",
        json={"version": empty_draft["version"]},
    )
    assert r.status_code == 409
    assert any(b["kind"] == "empty" for b in r.json()["error"]["details"]["reasons"])


# ---------------------------------------------------------------------------
# 4. Stale version, concurrency (two requests at once), duplicate publication
# ---------------------------------------------------------------------------


async def test_stale_versions_concurrent_requests_and_duplicate_publications(client):
    idea, draft = await _make_ready_draft(client, "Clean note for race check.")
    stale_ver = draft["version"] - 1

    # Stale versions rejected with 409
    assert (
        await client.put(
            f"content/drafts/{draft['id']}/blocks",
            json={
                "version": stale_ver,
                "blocks": [
                    {
                        "id": draft["blocks"][0]["id"],
                        "text": "Changed.",
                        "alt_text": None,
                    }
                ],
            },
        )
    ).status_code == 409
    assert (
        await client.post(
            f"content/drafts/{draft['id']}/ready", json={"version": stale_ver}
        )
    ).status_code == 409
    assert (
        await client.patch(
            f"content/ideas/{idea['id']}",
            json={"version": idea["version"] - 1, "note": "Stale"},
        )
    ).status_code == 409

    # Concurrent ready vs edit on an editing draft with the same version
    draft = (
        await client.put(
            f"content/drafts/{draft['id']}/blocks",
            json={
                "version": draft["version"],
                "blocks": [
                    {
                        "id": draft["blocks"][0]["id"],
                        "text": "Plain text before race.",
                        "alt_text": None,
                    }
                ],
            },
        )
    ).json()
    assert draft["status"] == "editing"
    v = draft["version"]
    res_ready, res_edit = await asyncio.gather(
        client.post(f"content/drafts/{draft['id']}/ready", json={"version": v}),
        client.put(
            f"content/drafts/{draft['id']}/blocks",
            json={
                "version": v,
                "blocks": [
                    {
                        "id": draft["blocks"][0]["id"],
                        "text": "Edited text with 99% unconfirmed claim.",
                        "alt_text": None,
                    }
                ],
            },
        ),
    )
    statuses = sorted([res_ready.status_code, res_edit.status_code])
    assert statuses == [200, 409], (res_ready.status_code, res_edit.status_code)
    latest = (await client.get(f"content/drafts/{draft['id']}")).json()
    # Invariant: NEVER ready with unapproved text or mismatched hash!
    if latest["status"] == "ready":
        assert "99%" not in latest["blocks"][0]["text"]
        assert latest["ready_sha256"] == latest["content_sha256"]
    else:
        assert latest["ready_sha256"] is None

    # Duplicate publication across X URL variants + concurrent publication requests
    _, pub_draft = await _make_ready_draft(client, "Clean post to record once.")
    today_iso = date.today().isoformat()
    p1, p2 = await asyncio.gather(
        client.post(
            "content/publications",
            json={
                "draft_id": pub_draft["id"],
                "platform": "x",
                "url": "https://x.com/alice/status/9876543210",
                "published_on": today_iso,
                "text_changed": False,
            },
        ),
        client.post(
            "content/publications",
            json={
                "draft_id": pub_draft["id"],
                "platform": "x",
                "url": "https://mobile.twitter.com/i/web/status/9876543210?s=20&t=xyz",
                "published_on": today_iso,
                "text_changed": False,
            },
        ),
    )
    assert p1.status_code == 200 and p2.status_code == 200
    assert p1.json()["id"] == p2.json()["id"]
    assert p1.json()["approved_sha256"] == pub_draft["ready_sha256"]

    # Third variant also returns same publication
    p3 = await client.post(
        "content/publications",
        json={
            "draft_id": pub_draft["id"],
            "platform": "x",
            "url": "https://twitter.com/otheruser/status/9876543210",
            "published_on": today_iso,
            "text_changed": True,
        },
    )
    assert p3.status_code == 200
    assert p3.json()["id"] == p1.json()["id"]
    pubs = (await client.get("content/publications")).json()["items"]
    assert sum(1 for p in pubs if p["post_id"] == "9876543210") == 1

    # Published draft cannot be edited or deleted
    pub_draft = (await client.get(f"content/drafts/{pub_draft['id']}")).json()
    assert pub_draft["status"] == "published"
    assert (
        await client.put(
            f"content/drafts/{pub_draft['id']}/blocks",
            json={
                "version": pub_draft["version"],
                "blocks": [
                    {
                        "id": pub_draft["blocks"][0]["id"],
                        "text": "Mutated",
                        "alt_text": None,
                    }
                ],
            },
        )
    ).status_code == 409
    assert (await client.delete(f"content/drafts/{pub_draft['id']}")).status_code == 409


# ---------------------------------------------------------------------------
# 5. CSV metrics (missing, negative, huge, formulas), unknown != 0, denominators
# ---------------------------------------------------------------------------


async def test_csv_metrics_hostile_cells_unknown_not_zero_and_denominators(client):
    yesterday = (date.today() - timedelta(days=1)).isoformat()
    today_iso = date.today().isoformat()
    p_a = (
        await client.post(
            "content/publications",
            json={
                "draft_id": None,
                "platform": "x",
                "url": "https://x.com/qa/status/111111111",
                "published_on": yesterday,
                "text_changed": False,
            },
        )
    ).json()
    p_b = (
        await client.post(
            "content/publications",
            json={
                "draft_id": None,
                "platform": "x",
                "url": "https://x.com/qa/status/222222222",
                "published_on": yesterday,
                "text_changed": False,
            },
        )
    ).json()
    p_c = (
        await client.post(
            "content/publications",
            json={
                "draft_id": None,
                "platform": "x",
                "url": "https://x.com/qa/status/333333333",
                "published_on": yesterday,
                "text_changed": False,
            },
        )
    ).json()

    csv_text = "\n".join(
        [
            "url,measured_on,impressions,likes,replies,reposts,clicks",
            # Row 1: missing replies, negative reposts, formula clicks -> all None, NOT 0!
            f"https://x.com/qa/status/111111111,{today_iso},1000,20,,-5,=SUM(A1:A5)",
            # Row 2: huge impressions (>= 10^15) + formula likes + @SUM + valid clicks
            f"https://x.com/qa/status/222222222,{today_iso},1000000000000000,=1+1,@SUM(1;2),+cmd|'/C calc'!A0,10",
            # Row 3: 0 impressions with known actions -> rate must be None (no div-by-zero)
            f"https://x.com/qa/status/333333333,{today_iso},0,0,0,0,0",
        ]
    )
    parsed = (await client.post("content/metrics/parse", json={"csv": csv_text})).json()
    assert len(parsed["rows"]) == 3
    assert parsed["warnings"], "Expected warnings for negative/huge/formula cells"

    r1 = next(r for r in parsed["rows"] if r["publication_id"] == p_a["id"])
    assert r1["impressions"] == 1000
    assert r1["likes"] == 20
    assert r1["replies"] is None  # missing -> None, NEVER 0
    assert r1["reposts"] is None  # negative -> None, NEVER 0
    assert r1["clicks"] is None  # formula -> None, NEVER 0

    r2 = next(r for r in parsed["rows"] if r["publication_id"] == p_b["id"])
    assert r2["impressions"] is None  # >= 10^15 rejected to unknown
    assert r2["likes"] is None
    assert r2["replies"] is None
    assert r2["reposts"] is None
    assert r2["clicks"] == 10

    r3 = next(r for r in parsed["rows"] if r["publication_id"] == p_c["id"])
    assert r3["impressions"] == 0

    # Save parsed rows, then verify duplicate save is 409 all-or-nothing
    saved = await client.post("content/metrics", json={"rows": parsed["rows"]})
    assert saved.status_code == 200

    # Negative / huge direct POST /content/metrics -> 422
    assert (
        await client.post(
            "content/metrics",
            json={
                "rows": [
                    {
                        "publication_id": p_a["id"],
                        "measured_on": yesterday,
                        "impressions": -1,
                    }
                ]
            },
        )
    ).status_code == 422
    assert (
        await client.post(
            "content/metrics",
            json={
                "rows": [
                    {
                        "publication_id": p_a["id"],
                        "measured_on": yesterday,
                        "impressions": 10**15,
                    }
                ]
            },
        )
    ).status_code == 422

    # All-or-nothing duplicate: batch contains 1 new valid date + 1 duplicate date -> 409, NEITHER saved
    dup = await client.post(
        "content/metrics",
        json={
            "rows": [
                {
                    "publication_id": p_a["id"],
                    "measured_on": yesterday,
                    "impressions": 500,
                    "likes": 5,
                    "replies": 1,
                    "reposts": 1,
                    "clicks": 3,
                },
                {
                    "publication_id": p_a["id"],
                    "measured_on": today_iso,
                    "impressions": 999,
                },
            ]
        },
    )
    assert dup.status_code == 409
    assert dup.json()["error"]["code"] == "duplicate"

    # Analytics: unknown parts NEVER treated as 0; denominator always preserved
    an = (await client.get("content/analytics")).json()
    by_pub = {row["publication"]["id"]: row for row in an["posts"]}
    assert by_pub[p_a["id"]]["engagement"] == {
        "value": None,
        "numerator": None,
        "denominator": 1000,
    }
    assert by_pub[p_b["id"]]["engagement"] == {
        "value": None,
        "numerator": None,
        "denominator": None,
    }
    assert by_pub[p_c["id"]]["engagement"] == {
        "value": None,
        "numerator": 0,
        "denominator": 0,
    }
    assert an["comparison"]["allowed"] is False

    # Add one fully measured post and confirm exact numerator/denominator/value
    p_d = (
        await client.post(
            "content/publications",
            json={
                "draft_id": None,
                "platform": "x",
                "url": "https://x.com/qa/status/444444444",
                "published_on": yesterday,
                "text_changed": False,
            },
        )
    ).json()
    assert (
        await client.post(
            "content/metrics",
            json={
                "rows": [
                    {
                        "publication_id": p_d["id"],
                        "measured_on": today_iso,
                        "impressions": 200,
                        "likes": 10,
                        "replies": 4,
                        "reposts": 2,
                        "clicks": 4,
                        "source": "manual",
                    }
                ]
            },
        )
    ).status_code == 200
    an2 = (await client.get("content/analytics")).json()
    eng_d = next(
        r["engagement"] for r in an2["posts"] if r["publication"]["id"] == p_d["id"]
    )
    assert eng_d == {
        "value": pytest.approx(20 / 200),
        "numerator": 20,
        "denominator": 200,
    }


# ---------------------------------------------------------------------------
# 6. Private & undecided ideas absent from chat, activity, search, Home, hosted models
# ---------------------------------------------------------------------------


async def test_private_and_undecided_ideas_absent_everywhere(
    client, monkeypatch, run_job
):
    priv_canary = "PRIV_CANARY_XY991"
    undec_canary = "UNDEC_CANARY_ZZ882"

    priv_idea = (
        await client.post(
            "content/ideas",
            json={"title": f"Secret note {priv_canary}", "note": f"Body {priv_canary}"},
        )
    ).json()
    priv_idea = (
        await client.patch(
            f"content/ideas/{priv_idea['id']}",
            json={"version": priv_idea["version"], "privacy": "private"},
        )
    ).json()
    undec_idea = (
        await client.post(
            "content/ideas",
            json={
                "title": f"Drafting note {undec_canary}",
                "note": f"Body {undec_canary}",
            },
        )
    ).json()
    priv_draft = (
        await client.post(
            "content/drafts",
            json={
                "format": "post",
                "idea_id": priv_idea["id"],
                "blocks": [{"text": f"Private body {priv_canary}.", "alt_text": None}],
            },
        )
    ).json()

    # 1. Activity, Search, Home must NEVER contain either canary
    act_text = (await client.get("activity")).text
    home_text = (await client.get("home")).text
    search_priv = (await client.get(f"search?q={priv_canary}")).json()["items"]
    search_undec = (await client.get(f"search?q={undec_canary}")).json()["items"]
    assert priv_canary not in act_text and undec_canary not in act_text
    assert priv_canary not in home_text and undec_canary not in home_text
    assert search_priv == [] and search_undec == []

    # 2. SIGNAL chat context rejects private/undecided idea & draft with 403, and list tools omit them
    sess = (
        await client.post("agents/signal/sessions", json={"title": "QA check"})
    ).json()
    for ctx_kind, ctx_id in (
        ("idea", priv_idea["id"]),
        ("idea", undec_idea["id"]),
        ("content_draft", priv_draft["id"]),
    ):
        resp = await client.post(
            f"sessions/{sess['id']}/messages",
            json={"content": "Read this", "context": {"kind": ctx_kind, "id": ctx_id}},
        )
        assert resp.status_code == 403, (ctx_kind, resp.status_code, resp.text)

    from atlas.agents.signal import context as sig_ctx

    async with engine.connect() as db:
        listed_ideas = str(await sig_ctx.read_ideas(None, db))
        listed_drafts = str(await sig_ctx.read_drafts(None, db))
    assert priv_canary not in listed_ideas and undec_canary not in listed_ideas
    assert priv_canary not in listed_drafts and undec_canary not in listed_drafts

    # 3. Hosted model input: configure a hosted profile (mocked network, zero real calls)
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test-fake-key-for-unit-only")
    monkeypatch.setenv("OPENAI_BASE_URL", "https://api.example.invalid/v1")
    fake_complete = AsyncMock(
        side_effect=AssertionError(
            "Hosted provider must NOT be called for private/undecided ideas!"
        )
    )
    monkeypatch.setattr(providers, "complete", fake_complete)

    # Enable openai_compatible provider and point 'balanced' profile at it
    en = await client.patch("providers/openai_compatible", json={"enabled": True})
    assert en.status_code == 200
    mps = (await client.get("model-profiles")).json()["items"]
    bal = next(p for p in mps if p["profile"] == "balanced")
    upd = await client.put(
        "model-profiles/balanced",
        json={
            "profile": "balanced",
            "provider": "openai_compatible",
            "model": "gpt-fake",
            "temperature": bal["temperature"],
            "max_tokens": bal["max_tokens"],
            "version": bal["version"],
        },
    )
    assert upd.status_code == 200

    # Requesting a hosted draft or edit on private or undecided idea -> 409 private_idea
    for iid in (priv_idea["id"], undec_idea["id"]):
        r = await client.post(f"content/ideas/{iid}/drafts", json={"format": "post"})
        assert r.status_code == 409
        assert r.json()["error"]["code"] == "private_idea"
    r_edit = await client.post(
        f"content/drafts/{priv_draft['id']}/edit",
        json={
            "block_id": priv_draft["blocks"][0]["id"],
            "start": 0,
            "end": 12,
            "action": "shorten",
        },
    )
    assert r_edit.status_code == 409
    assert r_edit.json()["error"]["code"] == "private_idea"

    # Worker race check: enqueue while ok_to_publish, flip to private BEFORE worker runs -> must NOT call hosted provider!
    ok_idea = (
        await client.patch(
            f"content/ideas/{undec_idea['id']}",
            json={"version": undec_idea["version"], "privacy": "ok_to_publish"},
        )
    ).json()
    enq = await client.post(
        f"content/ideas/{ok_idea['id']}/drafts", json={"format": "post"}
    )
    assert enq.status_code == 202
    run_id = enq.json()["run"]["id"]

    # Flip back to private BEFORE worker executes!
    ok_idea = (await client.get(f"content/ideas/{ok_idea['id']}")).json()
    flip_back = await client.patch(
        f"content/ideas/{ok_idea['id']}",
        json={"version": ok_idea["version"], "privacy": "private"},
    )
    assert flip_back.status_code == 200, flip_back.text
    await run_job(client, run_id, expected="failed")
    assert fake_complete.await_count == 0
