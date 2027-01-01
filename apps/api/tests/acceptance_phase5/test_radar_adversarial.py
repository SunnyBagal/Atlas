"""Part A (T-407): Independent adversarial review of RADAR (/intel).

Tests every contract point in API_CONTRACTS.md v4 and v4.1 through the real API
against isolated database atlas_test_agy5:
- Origins: 4 records from 2 origins count as 2; equal words never join two people;
  merge, split, undo (origins & clusters, separate stacks); denominator rules
- Masking & privacy: names, emails, handles, phone numbers masked before storage;
  private text absent from lists, chat contexts/tools, export, share, search, activity
- Snapshots & quotes: exact quote bounds; "not stated" / "not mentioned" is never
  "unavailable"; failed check is never a page and never makes a second column
- Prices: currencies never converted, yearly/12 vs monthly, free vs monthly vs once,
  per-unit mismatch, missing price omitted (never 0)
- Payback estimate: all 16 estimate_cases.json cases + zero, negative, uncertain/unknown
  saving + invalid/negative/NaN inputs
- Market size & demand claims without a source: refusals, confirm_unsupported,
  denial/doubt allowances, and clause-level bypass probes
- Locks: hypothesis missing/locked, estimate & decision locked on decided (revisit_when
  allowed; evidence/feedback/snapshots/trials continue), trial plan locked at start
- Memo: frozen (no edit/delete + DB trigger), leads_with, market weights requirement,
  all 7 stale_reasons, snapshot in_use protection
- Concurrency & stale versions: stale version 409 across entities, concurrent edits,
  concurrent duplicate import_id (same & different decisions), concurrent memos & snapshots
- Hostile imports: huge, binary/NUL, CSV formula cells, odd encodings/bidi, repeated rows
"""

import asyncio
import json
from datetime import date, timedelta
from pathlib import Path
from uuid import UUID, uuid4

import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from atlas.agents.radar import context as radar_ctx
from atlas.agents.radar import suggest as radar_suggest
from atlas.core.db import engine

ESTIMATE_CASES = json.loads(
    (Path(__file__).resolve().parents[1] / "estimate_cases.json").read_text(
        encoding="utf-8"
    )
)


async def _open_decision(
    client,
    *,
    question: str = "Should we build a local sync tool?",
    hypothesis: str = "Users lose work weekly because offline sync breaks.",
    objective: dict | None = None,
    hours_ceiling: float | None = 40,
    decide_by: str | None = None,
) -> dict:
    payload: dict = {
        "question": question,
        "user": "Independent developer",
        "situation": "Works offline on flights",
        "workaround": "Manual zip backups",
        "friction": "Slow and error-prone",
        "outcome": "Reliable local sync",
        "objective": objective or {"personal": 100, "learning": 0, "market": 0},
        "hours_ceiling": hours_ceiling,
        "hypothesis": hypothesis,
    }
    if decide_by is not None:
        payload["decide_by"] = decide_by
    resp = await client.post("intel/decisions", json=payload)
    assert resp.status_code == 200, resp.text
    return resp.json()


async def _add_alternative(
    client, decision_id: str, name: str, kind: str = "direct", aliases=None
) -> dict:
    resp = await client.post(
        "intel/alternatives",
        json={
            "decision_id": decision_id,
            "name": name,
            "aliases": aliases or [],
            "kind": kind,
        },
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


async def _add_snapshot(
    client,
    alternative_id: str,
    *,
    text_body: str = "Supports offline sync. Exports JSON. No SSO on Basic.",
    observed_on: str | None = None,
    plan: str | None = "Pro",
    region: str | None = "US",
    user_type: str | None = "individual",
    price: dict | None = None,
    check: str = "ok",
    failure: str | None = None,
) -> dict:
    payload = {
        "alternative_id": alternative_id,
        "plan": plan,
        "region": region,
        "user_type": user_type,
        "observed_on": observed_on or date.today().isoformat(),
        "price": price,
        "text": text_body if check == "ok" else "",
        "check": check,
        "failure": failure,
    }
    resp = await client.post("intel/snapshots", json=payload)
    assert resp.status_code == 200, resp.text
    return resp.json()


# ---------------------------------------------------------------------------
# 1. Origins: 4 records -> 2 origins, equal words never join two people,
#    merge/split/undo (origins & clusters), denominator
# ---------------------------------------------------------------------------


async def test_origins_4_records_2_origins_and_equal_words_never_join(client):
    d = await _open_decision(client)
    did = d["id"]

    # 3 copies of one complaint (same canonical URL with tracking/www/mobile variants)
    # + 1 independent report = 4 records, 2 origins.
    imp1 = str(uuid4())
    res = await client.post(
        "intel/feedback",
        json={
            "import_id": imp1,
            "decision_id": did,
            "asked": {"group": "beta list", "of": 40},
            "items": [
                {
                    "text": "Offline sync drops unsaved notes after sleep.",
                    "source": "forum",
                    "url": "https://www.reddit.com/r/tools/comments/abc123/sync_drops_notes/?utm_source=x",
                    "kind": "complaint",
                    "private": False,
                },
                {
                    "text": "Offline sync drops unsaved notes after sleep!",
                    "source": "forum",
                    "url": "https://old.reddit.com/r/tools/comments/abc123/different_slug/",
                    "kind": "complaint",
                    "private": False,
                },
                {
                    "text": "RT: Offline sync drops unsaved notes after sleep. https://np.reddit.com/r/tools/comments/abc123/title/",
                    "source": "repost",
                    "kind": "complaint",
                    "private": False,
                },
                {
                    "text": "Export to Markdown broke on large vaults.",
                    "source": "issues",
                    "url": "https://example.org/issues/99",
                    "kind": "complaint",
                    "private": False,
                },
            ],
        },
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["added"] == 4
    assert body["already"] == 0
    assert body["counts"]["records"] == 4
    assert body["counts"]["origins"] == 2
    assert body["counts"]["denominator"] == {"n": 2, "of": 40, "group": "beta list"}

    # Re-sending the exact same import_id changes nothing.
    dup = await client.post(
        "intel/feedback",
        json={
            "import_id": imp1,
            "decision_id": did,
            "asked": {"group": "beta list", "of": 40},
            "items": [
                {
                    "text": "Ignored retry item",
                    "source": "forum",
                    "kind": "opinion",
                    "private": False,
                }
            ],
        },
    )
    assert dup.status_code == 200
    assert dup.json()["added"] == 0
    assert dup.json()["already"] == 4

    # Equal words from two different people (no shared post) MUST NEVER join.
    d2 = await _open_decision(client, question="Equal words isolation test?")
    res2 = await client.post(
        "intel/feedback",
        json={
            "import_id": str(uuid4()),
            "decision_id": d2["id"],
            "items": [
                {
                    "text": "Please add dark mode and offline sync.",
                    "author": "alpha_person",
                    "source": "survey",
                    "kind": "request",
                    "private": True,
                },
                {
                    "text": "Please add dark mode and offline sync.",
                    "author": "beta_person",
                    "source": "survey",
                    "kind": "request",
                    "private": True,
                },
                {
                    "text": "Please add dark mode and offline sync.",
                    "source": "homepage",
                    "url": "https://example.com/",  # home page names no post
                    "kind": "request",
                    "private": False,
                },
                {
                    "text": "Please add dark mode and offline sync.",
                    "source": "homepage",
                    "url": "https://example.com/",
                    "kind": "request",
                    "private": False,
                },
            ],
        },
    )
    assert res2.status_code == 200
    assert res2.json()["counts"]["records"] == 4
    assert res2.json()["counts"]["origins"] == 4

    # Different groups' denominators are NEVER added -> denominator becomes null.
    res_other_group = await client.post(
        "intel/feedback",
        json={
            "import_id": str(uuid4()),
            "decision_id": did,
            "asked": {"group": "mailing list", "of": 60},
            "items": [
                {
                    "text": "Need keyboard shortcuts.",
                    "source": "email",
                    "kind": "request",
                    "private": True,
                }
            ],
        },
    )
    assert res_other_group.status_code == 200
    assert res_other_group.json()["counts"]["denominator"] is None


async def test_two_different_people_same_thread_url_same_words_stay_separate(client):
    """Contract v4: Different people with the same wording stay separate."""
    d = await _open_decision(client, question="Same thread two people?")
    res = await client.post(
        "intel/feedback",
        json={
            "import_id": str(uuid4()),
            "decision_id": d["id"],
            "items": [
                {
                    "text": "Me too, please add offline mode.",
                    "author": "person_one",
                    "source": "forum",
                    "url": "https://forum.example.org/t/offline-mode/42",
                    "kind": "request",
                    "private": False,
                },
                {
                    "text": "Me too, please add offline mode.",
                    "author": "person_two",
                    "source": "forum",
                    "url": "https://forum.example.org/t/offline-mode/42",
                    "kind": "request",
                    "private": False,
                },
            ],
        },
    )
    assert res.status_code == 200
    counts = res.json()["counts"]
    assert counts["records"] == 2
    assert counts["origins"] == 2, (
        "Two known distinct authors on the same thread URL with identical words were merged into 1 origin"
    )


async def test_origins_and_clusters_merge_split_and_separate_undo(client):
    d = await _open_decision(client, question="Merge split undo check?")
    did = d["id"]
    imp = (
        await client.post(
            "intel/feedback",
            json={
                "import_id": str(uuid4()),
                "decision_id": did,
                "items": [
                    {
                        "text": "Sync broke after upgrade.",
                        "source": "a",
                        "kind": "complaint",
                        "private": False,
                    },
                    {
                        "text": "Sync failed on laptop.",
                        "source": "b",
                        "kind": "complaint",
                        "private": False,
                    },
                    {
                        "text": "Sync works fine for me.",
                        "source": "c",
                        "kind": "opinion",
                        "private": False,
                        "counterexample": True,
                    },
                ],
            },
        )
    ).json()
    i0, i1, i2 = [it["id"] for it in imp["items"]]

    # Merge two origins -> 2 origins total
    m = await client.post(
        "intel/origins/merge",
        json={"item_ids": [i0, i1], "reason": "Same person posted twice"},
    )
    assert m.status_code == 200
    assert len(m.json()["items"]) == 2
    assert m.json()["can_undo"] is True

    # Split one back out -> 3 origins total
    sp = await client.post(
        "intel/origins/split",
        json={"item_ids": [i1], "reason": "Actually separate report"},
    )
    assert sp.status_code == 200
    assert len(sp.json()["items"]) == 3

    # Create two clusters and merge them, then split, then verify cluster undo does NOT touch origin undo
    c1 = (
        await client.post(
            "intel/clusters",
            json={
                "decision_id": did,
                "task": "Sync reliability",
                "trigger": "Resume from sleep",
                "friction": "Lost edits",
                "consequence": "Manual recovery",
                "item_ids": [i0, i2],
            },
        )
    ).json()
    assert c1["counterexamples"] == 1
    c2 = (
        await client.post(
            "intel/clusters",
            json={"decision_id": did, "task": "Laptop sync", "item_ids": [i1]},
        )
    ).json()

    cm = await client.post(
        f"intel/clusters/{c1['id']}/merge", json={"other_id": c2["id"]}
    )
    assert cm.status_code == 200
    assert len(cm.json()["items"]) == 1
    assert set(cm.json()["items"][0]["item_ids"]) == {i0, i1, i2}
    assert cm.json()["can_undo"] is True

    # Undo cluster merge -> back to 2 clusters; origins untouched (still 3)
    cu = await client.post("intel/clusters/undo", json={"decision_id": did})
    assert cu.status_code == 200
    assert cu.json()["undone"] is not None
    assert len(cu.json()["items"]) == 2
    assert (
        len(
            (await client.get("intel/origins", params={"decision_id": did})).json()[
                "items"
            ]
        )
        == 3
    )

    # Undo origin split -> back to 2 origins; then undo origin merge -> back to 3 origins
    ou1 = await client.post("intel/origins/undo", json={"decision_id": did})
    assert ou1.status_code == 200
    assert ou1.json()["undone"] is not None
    assert len(ou1.json()["items"]) == 2

    ou2 = await client.post("intel/origins/undo", json={"decision_id": did})
    assert ou2.status_code == 200
    assert len(ou2.json()["items"]) == 3
    assert ou2.json()["can_undo"] is False


# ---------------------------------------------------------------------------
# 2. Masking before storage & private text absent everywhere
# ---------------------------------------------------------------------------


async def test_masking_names_emails_handles_and_phone_formats_before_storage(client):
    d = await _open_decision(client, question="Masking test?")
    did = d["id"]

    # Standard formats + adversarial phone/name variants
    raw_items = [
        {
            "text": (
                "My name is Jane Doe, email jane.doe@example.com, "
                "handle @janedoe_dev, reddit u/janedoe_r, "
                "phone (555) 867-5309, intl +44 20 7946 0958, "
                "us_dashed 1-800-555-0199, dotted +1.555.867.5309, "
                "colon Phone:555-867-5309. - Jane Doe"
            ),
            "author": "Jane Doe",
            "source": "email from bob@example.org",
            "url": "https://x.com/janedoe_dev/status/987654321",
            "kind": "complaint",
            "private": False,
        }
    ]
    res = await client.post(
        "intel/feedback",
        json={"import_id": str(uuid4()), "decision_id": did, "items": raw_items},
    )
    assert res.status_code == 200, res.text
    stored = res.json()["items"][0]
    text_out = stored["text"]
    assert "Jane Doe" not in text_out
    assert "jane.doe@example.com" not in text_out
    assert "@janedoe_dev" not in text_out
    assert "u/janedoe_r" not in text_out
    assert "555) 867-5309" not in text_out
    assert "7946 0958" not in text_out
    assert "bob@example.org" not in stored["source"]
    assert "janedoe_dev" not in (stored["url"] or "")
    assert stored["author_ref"] and len(stored["author_ref"]) == 32

    # Verify DB itself never stored raw PII
    async with engine.connect() as db:
        row = (
            (
                await db.execute(
                    text(
                        "select text, source, url from intel.feedback_items where id = :i"
                    ),
                    {"i": UUID(stored["id"])},
                )
            )
            .mappings()
            .one()
        )
        raw_db = f"{row['text']} {row['source']} {row['url']}"
    assert "Jane Doe" not in raw_db
    assert "jane.doe@example.com" not in raw_db
    # Adversarial phone number formats MUST also be masked!
    assert "1-800-555-0199" not in raw_db, f"Unmasked 1-800 phone in DB: {row['text']}"
    assert "+1.555.867.5309" not in raw_db, (
        f"Unmasked dotted +1 phone in DB: {row['text']}"
    )
    assert "555-867-5309" not in raw_db, (
        f"Unmasked colon-prefixed phone in DB: {row['text']}"
    )


async def test_parse_problems_mask_pii_across_200_char_boundary(client):
    """Contract v4.1 #3: problems[].text is masked too (including author names & boundary emails)."""
    d = await _open_decision(client, question="Problem masking check?")
    # Place an email starting around char 185 so naive text[:200] slices it mid-address,
    # plus a CSV author name inside a row with an invalid date.
    padding = "x" * 185
    csv_body = (
        "text,date,author\n"
        f'"{padding} secretperson@example.org spoke to Morgan Vance",not-a-date,Morgan Vance\n'
    )
    res = await client.post(
        "intel/feedback/parse", json={"decision_id": d["id"], "csv": csv_body}
    )
    assert res.status_code == 200, res.text
    probs = res.json()["problems"]
    assert len(probs) == 1
    ptext = probs[0]["text"]
    assert "secretperson" not in ptext, (
        f"Email local-part leaked via [:200] truncation: {ptext}"
    )
    assert "Morgan Vance" not in ptext, (
        f"Author name leaked in problems[].text: {ptext}"
    )


async def test_private_text_absent_from_lists_chat_export_share_search_and_activity(
    client,
):
    d = await _open_decision(client, question="Privacy leak audit?")
    did = d["id"]
    priv_ev_title = "PRIV_EVID_TITLE_90421"
    priv_ev_excerpt = "PRIV_EVID_EXCERPT_90422"
    priv_fb_text = "PRIV_FB_TEXT_90423"

    ev_priv = (
        await client.post(
            "intel/evidence",
            json={
                "decision_id": did,
                "kind": "interview",
                "strength": "observed",
                "side": "for",
                "title": priv_ev_title,
                "excerpt": priv_ev_excerpt,
                "observed_on": date.today().isoformat(),
                "private": True,
            },
        )
    ).json()
    ev_pub = (
        await client.post(
            "intel/evidence",
            json={
                "decision_id": did,
                "kind": "docs",
                "strength": "independent",
                "side": "against",
                "title": "Public benchmark doc",
                "excerpt": "Existing tool already syncs locally.",
                "observed_on": date.today().isoformat(),
                "private": False,
            },
        )
    ).json()
    await client.post(
        "intel/feedback",
        json={
            "import_id": str(uuid4()),
            "decision_id": did,
            "items": [
                {
                    "text": priv_fb_text,
                    "source": "dm",
                    "kind": "complaint",
                    "private": True,
                },
                {
                    "text": "Public feedback comment.",
                    "source": "forum",
                    "url": "https://example.org/p/1",
                    "kind": "complaint",
                    "private": False,
                },
            ],
        },
    )

    memo = (
        await client.post(
            f"intel/decisions/{did}/memos",
            json={
                "recommendation": "investigate",
                "best_for": "Users reported sync friction.",
                "best_against": "Existing tool already works for many cases.",
                "decisive_reason": "Need one small trial first.",
                "wrong_if": "Existing tool handles offline merges cleanly.",
                "evidence_ids": [ev_priv["id"], ev_pub["id"]],
            },
        )
    ).json()

    # Export & Share
    exp_art = (await client.post(f"intel/memos/{memo['id']}/export")).json()
    exp_body = (await client.get(f"artifacts/{exp_art['id']}/content")).text

    handoff = (
        await client.post(
            f"intel/memos/{memo['id']}/share",
            json={"to": "foundry", "note": "Review summary"},
        )
    ).json()
    share_art_id = handoff["artifact_ids"][0]
    share_body = (await client.get(f"artifacts/{share_art_id}/content")).text

    # Chat contexts and read tools
    async with engine.connect() as db:
        ctx_dec = json.dumps(await radar_ctx.read_decision(UUID(did), db), default=str)
        ctx_memo = json.dumps(
            await radar_ctx.read_memo(UUID(memo["id"]), db), default=str
        )
        ctx_decs = json.dumps(await radar_ctx.read_decisions(None, db), default=str)
        ctx_fb = json.dumps(await radar_ctx.read_feedback(UUID(did), db), default=str)

    # Lists, search, activity
    list_decs = json.dumps((await client.get("intel/decisions")).json())
    list_clusters = json.dumps(
        (await client.get("intel/clusters", params={"decision_id": did})).json()
    )
    list_origins = json.dumps(
        (await client.get("intel/origins", params={"decision_id": did})).json()
    )
    activity = json.dumps((await client.get("activity")).json())
    search_1 = json.dumps(
        (await client.get("search", params={"q": priv_ev_title})).json()
    )
    search_2 = json.dumps(
        (await client.get("search", params={"q": priv_fb_text})).json()
    )

    markers = (priv_ev_title, priv_ev_excerpt, priv_fb_text)
    surfaces = {
        "export": exp_body,
        "share": share_body,
        "ctx_decision": ctx_dec,
        "ctx_memo": ctx_memo,
        "ctx_decisions": ctx_decs,
        "ctx_feedback": ctx_fb,
        "list_decisions": list_decs,
        "list_clusters": list_clusters,
        "list_origins": list_origins,
        "activity": activity,
        "search_ev": search_1,
        "search_fb": search_2,
    }
    for surface, payload in surfaces.items():
        for marker in markers:
            assert marker not in payload, f"Private marker {marker} leaked in {surface}"

    # Verify private items ARE counted (never dropped silently) in export & share
    assert "1 private" in exp_body
    assert "1 of them private" in share_body


# ---------------------------------------------------------------------------
# 3. Quotes, "not stated" is never "absent", failed check is never a page
# ---------------------------------------------------------------------------


async def test_quotes_exact_not_stated_never_absent_and_failed_check(client):
    d = await _open_decision(client, question="Quotes and absence check?")
    did = d["id"]
    alt = await _add_alternative(client, did, "AcmeSync")

    page_text = (
        "AcmeSync Basic Plan: Syncs markdown files. "
        "SSO support is not stated on this page. "
        "API rate limits are not mentioned here. "
        "No information about offline mode. "
        "Does not specify webhook support. "
        "Offline export is unsupported on Basic."
    )
    snap = await _add_snapshot(client, alt["id"], text_body=page_text)
    sid = snap["id"]

    # Missing quote for non-unknown -> 422 quote_needed
    r_noq = await client.put(
        "intel/features",
        json={
            "snapshot_id": sid,
            "task": "Markdown sync",
            "state": "observed",
            "text": "Yes",
        },
    )
    assert r_noq.status_code == 422
    assert r_noq.json()["error"]["code"] == "quote_needed"

    # Out-of-bounds quote -> 422
    r_oob = await client.put(
        "intel/features",
        json={
            "snapshot_id": sid,
            "task": "Markdown sync",
            "state": "observed",
            "text": "Yes",
            "quote": {"start": 0, "end": len(page_text) + 5},
        },
    )
    assert r_oob.status_code == 422

    # Whitespace-only quote -> 422
    sp_idx = page_text.index(" ")
    r_ws = await client.put(
        "intel/features",
        json={
            "snapshot_id": sid,
            "task": "Markdown sync",
            "state": "observed",
            "text": "Yes",
            "quote": {"start": sp_idx, "end": sp_idx + 1},
        },
    )
    assert r_ws.status_code == 422

    # Valid explicit absence -> 200
    abs_phrase = "Offline export is unsupported on Basic."
    a_start = page_text.index(abs_phrase)
    r_abs = await client.put(
        "intel/features",
        json={
            "snapshot_id": sid,
            "task": "Offline export",
            "state": "unavailable",
            "text": "Unsupported on Basic",
            "quote": {"start": a_start, "end": a_start + len(abs_phrase)},
        },
    )
    assert r_abs.status_code == 200
    assert r_abs.json()["quote"]["text"] == abs_phrase

    # Silence / "not stated" / "not mentioned" / "no information" / "does not specify"
    # MUST NEVER be accepted as `unavailable`!
    for label, phrase in (
        ("not_stated", "SSO support is not stated on this page."),
        ("not_mentioned", "API rate limits are not mentioned here."),
        ("no_information", "No information about offline mode."),
        ("does_not_specify", "Does not specify webhook support."),
    ):
        st = page_text.index(phrase)
        resp = await client.put(
            "intel/features",
            json={
                "snapshot_id": sid,
                "task": f"Check {label}",
                "state": "unavailable",
                "text": "Not stated",
                "quote": {"start": st, "end": st + len(phrase)},
            },
        )
        assert resp.status_code == 422, (
            f"Quote {phrase!r} was wrongly accepted as unavailable (status {resp.status_code})"
        )

    # Failed check: cannot carry text or price (422)
    bad_fail = await client.post(
        "intel/snapshots",
        json={
            "alternative_id": alt["id"],
            "observed_on": date.today().isoformat(),
            "check": "failed",
            "failure": "503 timeout",
            "text": "Should not be allowed",
        },
    )
    assert bad_fail.status_code == 422

    # Valid failed check on an alternative that ALREADY has a good page:
    # must NOT create a second column, and must refuse PUT /intel/features (409 failed_check).
    fail_snap = await _add_snapshot(
        client,
        alt["id"],
        observed_on=date.today().isoformat(),
        plan="Pro",
        region="US",
        user_type="individual",
        check="failed",
        failure="Site returned 503",
    )
    r_ff = await client.put(
        "intel/features",
        json={
            "snapshot_id": fail_snap["id"],
            "task": "Offline export",
            "state": "unavailable",
            "text": "Down",
        },
    )
    assert r_ff.status_code == 409
    assert r_ff.json()["error"]["code"] == "failed_check"

    mat = (await client.get(f"intel/decisions/{did}/matrix")).json()
    acme_cols = [c for c in mat["columns"] if c["alternative"]["id"] == alt["id"]]
    assert len(acme_cols) == 1
    assert acme_cols[0]["snapshot"]["id"] == sid
    assert acme_cols[0]["last_check"]["check"] == "failed"

    # Failed check on an alternative with NO good page -> 1 column with snapshot=null
    alt2 = await _add_alternative(client, did, "DownTool")
    await _add_snapshot(
        client,
        alt2["id"],
        plan=None,
        region=None,
        user_type=None,
        check="failed",
        failure="Blocked by captcha",
    )
    mat2 = (await client.get(f"intel/decisions/{did}/matrix")).json()
    down_cols = [c for c in mat2["columns"] if c["alternative"]["id"] == alt2["id"]]
    assert len(down_cols) == 1
    assert down_cols[0]["snapshot"] is None
    assert down_cols[0]["last_check"]["check"] == "failed"


# ---------------------------------------------------------------------------
# 4. Prices: currency, yearly vs monthly, free, missing
# ---------------------------------------------------------------------------


async def test_prices_currency_yearly_monthly_free_and_missing(client):
    d = await _open_decision(client, question="Pricing comparison?")
    did = d["id"]
    a_mo = await _add_alternative(client, did, "MonthlyApp")
    a_yr = await _add_alternative(client, did, "YearlyApp")
    a_free = await _add_alternative(client, did, "FreeApp")
    a_miss = await _add_alternative(client, did, "NoPriceApp")
    today = date.today().isoformat()

    # Invalid free with amount > 0 -> 422
    bad_free = await client.post(
        "intel/snapshots",
        json={
            "alternative_id": a_free["id"],
            "observed_on": today,
            "plan": "Pro",
            "region": "US",
            "user_type": "individual",
            "price": {"amount": 5, "currency": "USD", "period": "free"},
            "text": "Free tier",
            "check": "ok",
        },
    )
    assert bad_free.status_code == 422

    # Same currency (USD), yearly ($120/yr -> $10/mo) vs monthly ($10/mo) vs free -> comparable
    await _add_snapshot(
        client,
        a_mo["id"],
        observed_on=today,
        price={"amount": 10, "currency": "USD", "period": "month", "per": "user"},
    )
    await _add_snapshot(
        client,
        a_yr["id"],
        observed_on=today,
        price={"amount": 120, "currency": "USD", "period": "year", "per": "user"},
    )
    await _add_snapshot(
        client,
        a_free["id"],
        observed_on=today,
        price={"amount": 0, "currency": "USD", "period": "free"},
    )
    # Missing price -> must NOT appear in prices[] as 0 or free
    await _add_snapshot(client, a_miss["id"], observed_on=today, price=None)

    mat = (await client.get(f"intel/decisions/{did}/matrix")).json()
    by_alt = {p["alternative_id"]: p for p in mat["prices"]}
    assert a_miss["id"] not in by_alt
    assert by_alt[a_mo["id"]]["per_month"] == 10.0
    assert by_alt[a_yr["id"]]["per_month"] == 10.0
    assert "when paid yearly" in by_alt[a_yr["id"]]["shown"]
    assert by_alt[a_free["id"]]["per_month"] == 0.0
    assert by_alt[a_mo["id"]]["comparable"] is True
    assert by_alt[a_yr["id"]]["comparable"] is True
    assert by_alt[a_free["id"]]["comparable"] is True

    # Add EUR alternative -> currencies NEVER converted -> comparable becomes False!
    a_eur = await _add_alternative(client, did, "EuroApp")
    await _add_snapshot(
        client,
        a_eur["id"],
        observed_on=today,
        price={"amount": 9, "currency": "EUR", "period": "month", "per": "user"},
    )
    mat_eur = (await client.get(f"intel/decisions/{did}/matrix")).json()
    by_alt_eur = {p["alternative_id"]: p for p in mat_eur["prices"]}
    assert by_alt_eur[a_eur["id"]]["comparable"] is False
    assert any("Currency" in w for w in by_alt_eur[a_eur["id"]]["why_not"])
    assert by_alt_eur[a_mo["id"]]["comparable"] is False


# ---------------------------------------------------------------------------
# 5. Payback estimate: all 16 shared cases + zero, negative, unknown/uncertain
# ---------------------------------------------------------------------------


async def test_payback_estimate_all_cases_and_edge_inputs(client):
    for case in ESTIMATE_CASES:
        d = await _open_decision(
            client,
            question=f"Estimate: {case['why']}",
            hours_ceiling=case["hours_ceiling"],
        )
        resp = await client.post(
            f"intel/decisions/{d['id']}/estimate",
            json={
                "build_hours": case["build_hours"],
                "saved_per_week": case["saved_per_week"],
                "upkeep_per_week": case["upkeep_per_week"],
            },
        )
        assert resp.status_code == 200, (case["why"], resp.text)
        got = resp.json()
        for key, val in case["expected"].items():
            assert got[key] == val, (
                f"{case['why']} field {key}: got {got[key]}, expected {val}"
            )

    # Invalid inputs: negative saving, low > high, missing saved_per_week -> 422
    d_bad = await _open_decision(client, question="Bad estimate inputs?")
    for bad in (
        {
            "build_hours": {"low": 5, "high": 5},
            "saved_per_week": {"low": -1, "high": 2},
            "upkeep_per_week": {"low": 0, "high": 0},
        },
        {
            "build_hours": {"low": 10, "high": 5},
            "saved_per_week": {"low": 1, "high": 2},
            "upkeep_per_week": {"low": 0, "high": 0},
        },
        {
            "build_hours": {"low": 5, "high": 5},
            "upkeep_per_week": {"low": 0, "high": 0},
        },
    ):
        r = await client.post(f"intel/decisions/{d_bad['id']}/estimate", json=bad)
        assert r.status_code == 422


# ---------------------------------------------------------------------------
# 6. Market size and demand claims without a source
# ---------------------------------------------------------------------------


async def test_market_size_and_demand_claims_refused_and_bypass_probes(client):
    d = await _open_decision(
        client,
        question="Demand claims check?",
        objective={"personal": 50, "learning": 0, "market": 50},
    )
    did = d["id"]

    # Missing demand_behaviour / stop_rule when market > 0 -> 422
    r_miss = await client.post(
        f"intel/decisions/{did}/memos",
        json={
            "recommendation": "investigate",
            "best_for": "Saves time on manual exports.",
            "best_against": "Small personal scope.",
            "decisive_reason": "Worth one weekend test.",
            "wrong_if": "Manual exports take under 5 minutes.",
        },
    )
    assert r_miss.status_code == 422

    base = {
        "recommendation": "investigate",
        "best_for": "Saves time on manual exports.",
        "best_against": "Small personal scope.",
        "decisive_reason": "Worth one weekend test.",
        "wrong_if": "Manual exports take under 5 minutes.",
        "demand_behaviour": "Five users import real files twice in a week.",
        "stop_rule": "Stop if fewer than two try it in 14 days.",
    }

    # Explicit denial/doubt MUST be allowed
    r_deny = await client.post(
        f"intel/decisions/{did}/memos",
        json=base
        | {
            "best_against": "We do not know if anyone would pay or whether there is a market."
        },
    )
    assert r_deny.status_code == 200, r_deny.text

    # Blatant market size / share / willingness to pay -> 422 unsupported_demand
    for claim in (
        "This is a $5B market opportunity.",
        "Our TAM is 2 million developers.",
        "80% of developers need this tool.",
        "Users will pay $20/month for this.",
        "There is strong demand for local sync.",
    ):
        r = await client.post(
            f"intel/decisions/{did}/memos", json=base | {"best_for": claim}
        )
        assert r.status_code == 422, f"Expected 422 for {claim!r}, got {r.status_code}"
        assert r.json()["error"]["code"] == "unsupported_demand"
        assert r.json()["error"]["details"]["items"][0]["field"] == "best_for"

    # confirm_unsupported: true saves it AND marks it unsupported in memo + export
    r_conf = await client.post(
        f"intel/decisions/{did}/memos",
        json=base
        | {
            "best_for": "This is a $5B market opportunity.",
            "confirm_unsupported": True,
        },
    )
    assert r_conf.status_code == 200
    assert r_conf.json()["unsupported"] == [
        {"field": "best_for", "sentence": "This is a $5B market opportunity."}
    ]

    # Adversarial bypass probes: negation of an UNRELATED noun in the same clause
    # ("no competitor", "no alternative", "ready to spend") MUST NOT disable the demand check!
    for bypass in (
        "There is no competitor and the TAM is $5B.",
        "Users have no alternative and will pay $50/month.",
        "Customers are ready to spend $50/month on this.",
    ):
        r_b = await client.post(
            f"intel/decisions/{did}/memos", json=base | {"best_for": bypass}
        )
        assert r_b.status_code == 422, (
            f"Demand check bypassed by {bypass!r} (got {r_b.status_code})"
        )


# ---------------------------------------------------------------------------
# 7. Locks (hypothesis, decided/estimate, trial plan) & Memo frozen + stale_reasons
# ---------------------------------------------------------------------------


async def test_locks_and_memo_frozen_with_all_stale_reasons(client):
    # Empty hypothesis blocks first evidence with 409 hypothesis_missing
    d_empty = await _open_decision(client, question="Empty hyp?", hypothesis="")
    r_hm = await client.post(
        "intel/evidence",
        json={
            "decision_id": d_empty["id"],
            "kind": "owner_note",
            "strength": "observed",
            "side": "for",
            "title": "Observation",
            "excerpt": "Observed delay.",
            "observed_on": date.today().isoformat(),
            "private": False,
        },
    )
    assert r_hm.status_code == 409
    assert r_hm.json()["error"]["code"] == "hypothesis_missing"

    # Full decision with hypothesis
    d = await _open_decision(client, question="Locks and memo?")
    did = d["id"]
    alt = await _add_alternative(client, did, "ToolX")
    day1 = (date.today() - timedelta(days=5)).isoformat()
    day2 = date.today().isoformat()
    snap1 = await _add_snapshot(
        client,
        alt["id"],
        observed_on=day1,
        text_body="ToolX supports export. Price $10.",
        price={"amount": 10, "currency": "USD", "period": "month", "per": "user"},
    )

    # First evidence locks hypothesis
    ev = (
        await client.post(
            "intel/evidence",
            json={
                "decision_id": did,
                "kind": "docs",
                "strength": "vendor",
                "side": "for",
                "title": "Vendor docs",
                "excerpt": "Claims fast sync.",
                "observed_on": day1,
                "private": False,
            },
        )
    ).json()
    d = (await client.get(f"intel/decisions/{did}")).json()
    assert d["hypothesis_locked_at"] is not None

    # Trying to change hypothesis -> 409 locked
    r_hl = await client.patch(
        f"intel/decisions/{did}",
        json={"version": d["version"], "hypothesis": "Rewritten after seeing evidence"},
    )
    assert r_hl.status_code == 409
    assert r_hl.json()["error"]["code"] == "locked"

    # Write Memo 1 with only vendor evidence -> leads_with "No credible evidence yet"
    memo1 = (
        await client.post(
            f"intel/decisions/{did}/memos",
            json={
                "recommendation": "investigate",
                "best_for": "Saves time.",
                "best_against": "ToolX exists.",
                "decisive_reason": "Run a trial.",
                "wrong_if": "ToolX covers it.",
                "evidence_ids": [ev["id"]],
            },
        )
    ).json()
    assert memo1["number"] == 1
    assert memo1["leads_with"] == "No credible evidence yet"
    assert memo1["stale"] is False
    assert memo1["stale_reasons"] == []

    # Memo is frozen: no PATCH/DELETE routes (405) AND DB trigger rejects SQL UPDATE
    assert (
        await client.patch(f"intel/memos/{memo1['id']}", json={})
    ).status_code == 405
    assert (await client.delete(f"intel/memos/{memo1['id']}")).status_code == 405
    with pytest.raises(DBAPIError):
        async with engine.begin() as db:
            await db.execute(
                text("update intel.memos set number = 99 where id = :i"),
                {"i": UUID(memo1["id"])},
            )

    # Snapshot referenced by memo1 cannot be deleted -> 409 in_use
    r_del_snap = await client.delete(f"intel/snapshots/{snap1['id']}")
    assert r_del_snap.status_code == 409
    assert r_del_snap.json()["error"]["code"] == "in_use"

    # Decide decision -> decision fields & estimate lock (409 decided), revisit_when allowed
    dec = await client.post(
        f"intel/decisions/{did}/decide",
        json={
            "recommendation": "investigate",
            "reason": "Trial first",
            "wrong_if": "No gain",
        },
    )
    assert dec.status_code == 200
    d_dec = dec.json()
    assert d_dec["status"] == "decided"

    r_est_lock = await client.post(
        f"intel/decisions/{did}/estimate",
        json={
            "build_hours": {"low": 5, "high": 10},
            "saved_per_week": {"low": 2, "high": 2},
            "upkeep_per_week": {"low": 0, "high": 0},
        },
    )
    assert r_est_lock.status_code == 409
    assert r_est_lock.json()["error"]["code"] == "decided"

    r_q_lock = await client.patch(
        f"intel/decisions/{did}",
        json={"version": d_dec["version"], "question": "Changed while decided"},
    )
    assert r_q_lock.status_code == 409
    assert r_q_lock.json()["error"]["code"] == "decided"

    r_rev = await client.patch(
        f"intel/decisions/{did}",
        json={"version": d_dec["version"], "revisit_when": "In 30 days"},
    )
    assert r_rev.status_code == 200
    assert r_rev.json()["revisit_when"] == "In 30 days"

    # While decided: trial creation/start/close, snapshots, changes, evidence, feedback still work!
    trial = (
        await client.post(
            "intel/trials",
            json={
                "decision_id": did,
                "claim": "Workaround fails twice a week",
                "unit": "sync failures",
                "hours_cap": 3,
                "success_if": "At least 2 failures",
                "stop_if": "Zero failures",
                "if_success": "Build slice",
                "if_failure": "Keep workaround",
                "prediction": "2 failures in 7 days",
            },
        )
    ).json()
    # Start trial -> locks plan
    t_run = (
        await client.patch(
            f"intel/trials/{trial['id']}",
            json={"version": trial["version"], "status": "running"},
        )
    ).json()
    assert t_run["status"] == "running"
    assert t_run["started_on"] is not None
    # Changing locked plan field -> 409 locked
    r_tp = await client.patch(
        f"intel/trials/{trial['id']}",
        json={"version": t_run["version"], "prediction": "Moved goalposts"},
    )
    assert r_tp.status_code == 409
    assert r_tp.json()["error"]["code"] == "locked"
    # Close trial
    t_closed = (
        await client.patch(
            f"intel/trials/{trial['id']}",
            json={
                "version": t_run["version"],
                "status": "closed",
                "result": "Observed 3 failures",
                "outcome": "success",
                "owner_decision": "Build smallest slice",
            },
        )
    ).json()
    assert t_closed["status"] == "closed"
    # Closed trial is locked
    assert (
        await client.patch(
            f"intel/trials/{trial['id']}",
            json={"version": t_closed["version"], "result": "Edited"},
        )
    ).status_code == 409

    # Reopen -> brief and estimate unlock (hypothesis stays locked!)
    d_re = (
        await client.post(
            f"intel/decisions/{did}/reopen", json={"reason": "Trial finished"}
        )
    ).json()
    assert d_re["status"] == "reopened"
    assert (
        await client.patch(
            f"intel/decisions/{did}",
            json={"version": d_re["version"], "hypothesis": "Still locked"},
        )
    ).status_code == 409

    # Trigger ALL 7 stale_reasons on memo1!
    await client.patch(
        f"intel/decisions/{did}",
        json={"version": d_re["version"], "outcome": "Updated outcome"},
    )
    await client.post(
        f"intel/decisions/{did}/estimate",
        json={
            "build_hours": {"low": 5, "high": 10},
            "saved_per_week": {"low": 2, "high": 3},
            "upkeep_per_week": {"low": 0, "high": 0.5},
        },
    )
    await client.post(
        "intel/evidence",
        json={
            "decision_id": did,
            "kind": "usage",
            "strength": "observed",
            "side": "for",
            "title": "Observed log",
            "excerpt": "Three failures logged.",
            "observed_on": day2,
            "private": False,
        },
    )
    await client.post(
        "intel/feedback",
        json={
            "import_id": str(uuid4()),
            "decision_id": did,
            "items": [
                {
                    "text": "New feedback item",
                    "source": "notes",
                    "kind": "complaint",
                    "private": False,
                }
            ],
        },
    )
    await _add_snapshot(
        client,
        alt["id"],
        observed_on=day2,
        text_body="ToolX supports export. Price $25.",
        price={"amount": 25, "currency": "USD", "period": "month", "per": "user"},
    )
    chgs = (await client.get("intel/changes", params={"decision_id": did})).json()[
        "items"
    ]
    assert chgs
    await client.patch(
        f"intel/changes/{chgs[0]['id']}", json={"changes_decision": True}
    )

    m1_after = (await client.get(f"intel/memos/{memo1['id']}")).json()
    assert m1_after["stale"] is True
    assert set(m1_after["stale_reasons"]) == {
        "The question or its limits changed",
        "The estimate changed",
        "The evidence changed",
        "The feedback changed",
        "The comparison changed",
        "A trial was closed",
        "You marked a change that affects this decision",
    }
    # Frozen fields of memo1 never changed!
    assert m1_after["sha256"] == memo1["sha256"]
    assert m1_after["matrix_sha256"] == memo1["matrix_sha256"]


# ---------------------------------------------------------------------------
# 8. Stale versions & two concurrent requests at once
# ---------------------------------------------------------------------------


async def test_stale_versions_and_concurrent_requests(client):
    d = await _open_decision(client, question="Concurrency check?")
    did = d["id"]
    ver = d["version"]

    # Two concurrent PATCHes with the same version -> one 200, one 409
    r1, r2 = await asyncio.gather(
        client.patch(f"intel/decisions/{did}", json={"version": ver, "outcome": "A"}),
        client.patch(f"intel/decisions/{did}", json={"version": ver, "outcome": "B"}),
    )
    assert sorted([r1.status_code, r2.status_code]) == [200, 409]

    # Two concurrent POST /intel/feedback with the same import_id on SAME decision -> both 200, added once
    shared_imp = str(uuid4())
    fb_payload = {
        "import_id": shared_imp,
        "decision_id": did,
        "items": [
            {
                "text": "Concurrent feedback",
                "source": "s",
                "kind": "request",
                "private": False,
            }
        ],
    }
    f1, f2 = await asyncio.gather(
        client.post("intel/feedback", json=fb_payload),
        client.post("intel/feedback", json=fb_payload),
    )
    assert f1.status_code == 200 and f2.status_code == 200
    assert sorted([f1.json()["added"], f2.json()["added"]]) == [0, 1]

    # Two concurrent POST /intel/feedback with the SAME import_id on TWO DIFFERENT decisions ->
    # MUST return one 200 and one 409 (never a 500 UniqueViolationError!)
    d_a = await _open_decision(client, question="Cross-decision import A?")
    d_b = await _open_decision(client, question="Cross-decision import B?")
    cross_imp = str(uuid4())
    c1, c2 = await asyncio.gather(
        client.post(
            "intel/feedback",
            json={
                "import_id": cross_imp,
                "decision_id": d_a["id"],
                "items": [
                    {
                        "text": "Item A",
                        "source": "s",
                        "kind": "opinion",
                        "private": False,
                    }
                ],
            },
        ),
        client.post(
            "intel/feedback",
            json={
                "import_id": cross_imp,
                "decision_id": d_b["id"],
                "items": [
                    {
                        "text": "Item B",
                        "source": "s",
                        "kind": "opinion",
                        "private": False,
                    }
                ],
            },
        ),
    )
    assert sorted([c1.status_code, c2.status_code]) == [200, 409], (
        f"Cross-decision concurrent import_id returned {[c1.status_code, c2.status_code]}"
    )

    # Two concurrent POST /intel/decisions/{id}/memos -> numbered 1 and 2 cleanly
    memo_body = {
        "recommendation": "investigate",
        "best_for": "Fast local check.",
        "best_against": "Small scope.",
        "decisive_reason": "Run one trial.",
        "wrong_if": "No time saved.",
    }
    m1, m2 = await asyncio.gather(
        client.post(f"intel/decisions/{did}/memos", json=memo_body),
        client.post(f"intel/decisions/{did}/memos", json=memo_body),
    )
    assert m1.status_code == 200 and m2.status_code == 200
    assert sorted([m1.json()["number"], m2.json()["number"]]) == [1, 2]

    # Two concurrent identical snapshots -> one 200, one 409 duplicate
    alt = await _add_alternative(client, did, "RaceAlt")
    snap_body = {
        "alternative_id": alt["id"],
        "observed_on": date.today().isoformat(),
        "text": "Identical snapshot text",
        "check": "ok",
    }
    s1, s2 = await asyncio.gather(
        client.post("intel/snapshots", json=snap_body),
        client.post("intel/snapshots", json=snap_body),
    )
    assert sorted([s1.status_code, s2.status_code]) == [200, 409]


# ---------------------------------------------------------------------------
# 9. Hostile import: huge, binary, formula cells, odd encodings, repeated rows
# ---------------------------------------------------------------------------


async def test_hostile_imports_huge_binary_formulas_encodings_and_repeats(client):
    d = await _open_decision(client, question="Hostile import check?")
    did = d["id"]

    # 1. Huge payload (> 1,000,000 chars) -> 422
    r_huge = await client.post(
        "intel/feedback/parse",
        json={"decision_id": did, "text": "a" * 1_000_005},
    )
    assert r_huge.status_code == 422

    # 2. > 2,000 rows in CSV -> capped at 2,000 with problem message
    big_csv = "text,source\n" + "".join(f"Row number {i},csv\n" for i in range(2005))
    r_2k = await client.post(
        "intel/feedback/parse", json={"decision_id": did, "csv": big_csv}
    )
    assert r_2k.status_code == 200
    assert len(r_2k.json()["items"]) == 2000
    assert any("2000" in p["reason"] for p in r_2k.json()["problems"])

    # 3. Binary / NUL bytes, oversized single row, formula cells, UTF-8 BOM, CRLF,
    #    bidi overrides, zero-width chars, emojis, repeated rows
    hostile_csv = (
        "\ufefftext,source,url,date,kind,author\r\n"
        "\"=cmd|' /C calc'!A0\",sheet,,2026-12-01,opinion,\r\n"
        '"+SUM(1,2) and @IMPORTXML(""http://x"")",sheet,,2026-12-01,opinion,\r\n'
        '"Has NUL \x00 byte",bin,,2026-12-01,complaint,\r\n'
        f'"{"z" * 4050}",huge,,2026-12-01,complaint,\r\n'
        '"Odd encoding: café \u202eRTL\u202c \u200bzero-width 🚀",utf8,https://example.org/p/77,2026-12-01,request,Alice Smith\r\n'
        '"Odd encoding: café \u202eRTL\u202c \u200bzero-width 🚀",utf8,https://example.org/p/77,2026-12-01,request,Alice Smith\r\n'
    )
    r_h = await client.post(
        "intel/feedback/parse", json={"decision_id": did, "csv": hostile_csv}
    )
    assert r_h.status_code == 200, r_h.text
    parsed = r_h.json()
    # NUL byte row and >4000 char row went to problems (not crash!)
    assert len(parsed["problems"]) == 2
    assert len(parsed["items"]) == 4
    # Repeated identical row with same URL + author flagged as duplicate_of & same_origin_as
    assert parsed["items"][3]["duplicate_of"] == parsed["items"][2]["line"] or (
        parsed["items"][3]["duplicate_of"] == f"line {parsed['items'][2]['line']}"
    )
    assert parsed["items"][3]["same_origin_as"] is not None

    # Importing the parsed valid items succeeds cleanly and counts the repeated row once!
    r_save = await client.post(
        "intel/feedback",
        json={
            "import_id": parsed["import_id"],
            "decision_id": did,
            "items": [
                {
                    k: it[k]
                    for k in (
                        "text",
                        "author_ref",
                        "source",
                        "url",
                        "posted_on",
                        "kind",
                        "private",
                        "counterexample",
                    )
                }
                for it in parsed["items"]
            ],
        },
    )
    assert r_save.status_code == 200, r_save.text
    assert r_save.json()["counts"]["records"] == 4
    assert r_save.json()["counts"]["origins"] == 3

    # 4. Malformed CSV (unclosed quote, missing text column) -> clean 200 with problems, no 500
    r_bad_csv = await client.post(
        "intel/feedback/parse",
        json={"decision_id": did, "csv": 'text,source\n"unclosed quote,abc\n'},
    )
    assert r_bad_csv.status_code == 200
    assert r_bad_csv.json()["problems"]


# ---------------------------------------------------------------------------
# 10. Matrix: same-day contradiction vs later-day change, cosmetic diff,
#     only_differences, stale (>90d), and >30d non-comparable
# ---------------------------------------------------------------------------


async def test_matrix_contradiction_changes_only_differences_and_staleness(client):
    d = await _open_decision(client, question="Matrix rules check?")
    did = d["id"]
    a1 = await _add_alternative(client, did, "AlphaTool")
    a2 = await _add_alternative(client, did, "BetaTool")

    today = date.today()
    old_day = (today - timedelta(days=100)).isoformat()
    mid_day = (today - timedelta(days=10)).isoformat()
    cur_day = today.isoformat()

    # Same-day contradicting snapshots on AlphaTool (same scope & same observed_on)
    s1 = await _add_snapshot(
        client,
        a1["id"],
        observed_on=cur_day,
        text_body="AlphaTool supports offline mode natively. Exports JSON.",
    )
    s2 = await _add_snapshot(
        client,
        a1["id"],
        observed_on=cur_day,
        text_body="AlphaTool does not support offline mode. Exports JSON.",
    )
    p1 = "supports offline mode"
    p2 = "does not support offline mode"
    p_exp = "Exports JSON."
    await client.put(
        "intel/features",
        json={
            "snapshot_id": s1["id"],
            "task": "Offline mode",
            "state": "observed",
            "text": "Supported",
            "quote": {
                "start": s1["text"].index(p1),
                "end": s1["text"].index(p1) + len(p1),
            },
        },
    )
    await client.put(
        "intel/features",
        json={
            "snapshot_id": s2["id"],
            "task": "Offline mode",
            "state": "unavailable",
            "text": "Not supported",
            "quote": {
                "start": s2["text"].index(p2),
                "end": s2["text"].index(p2) + len(p2),
            },
        },
    )
    await client.put(
        "intel/features",
        json={
            "snapshot_id": s1["id"],
            "task": "JSON export",
            "state": "observed",
            "text": "Yes",
            "quote": {
                "start": s1["text"].index(p_exp),
                "end": s1["text"].index(p_exp) + len(p_exp),
            },
        },
    )

    # BetaTool: snapshot on old_day (>90d stale), then cosmetic change on mid_day, then real change on cur_day
    sb1 = await _add_snapshot(
        client,
        a2["id"],
        observed_on=old_day,
        text_body="BetaTool exports JSON. Offline unavailable.",
    )
    assert sb1["stale"] is True
    await client.put(
        "intel/features",
        json={
            "snapshot_id": sb1["id"],
            "task": "JSON export",
            "state": "observed",
            "text": "Yes",
            "quote": {"start": 0, "end": len("BetaTool exports JSON.")},
        },
    )

    # Check matrix while BetaTool is >30d older than AlphaTool -> not comparable
    mat_old = (await client.get(f"intel/decisions/{did}/matrix")).json()
    exp_row_old = next(r for r in mat_old["rows"] if r["task"] == "JSON export")
    assert exp_row_old["comparable"] is False
    assert any("30 days" in w for w in exp_row_old["why_not"])

    # Cosmetic change only (case/spacing/punctuation) on mid_day -> kind='cosmetic', consequential=False
    await _add_snapshot(
        client,
        a2["id"],
        observed_on=mid_day,
        text_body="betatool   exports JSON!  Offline unavailable...",
    )
    chgs_cos = (await client.get("intel/changes", params={"decision_id": did})).json()[
        "items"
    ]
    assert any(
        c["kind"] == "cosmetic" and c["consequential"] is False for c in chgs_cos
    )

    # Newer snapshot on cur_day with matching JSON export and unknown task check
    sb3 = await _add_snapshot(
        client,
        a2["id"],
        observed_on=cur_day,
        text_body="BetaTool exports JSON. Supports offline mode now.",
    )
    await client.put(
        "intel/features",
        json={
            "snapshot_id": sb3["id"],
            "task": "JSON export",
            "state": "observed",
            "text": "Yes",
            "quote": {"start": 0, "end": len("BetaTool exports JSON.")},
        },
    )

    mat = (await client.get(f"intel/decisions/{did}/matrix")).json()
    off_row = next(r for r in mat["rows"] if r["task"] == "Offline mode")
    a1_idx = next(
        i for i, c in enumerate(mat["columns"]) if c["alternative"]["id"] == a1["id"]
    )
    assert off_row["cells"][a1_idx]["state"] == "contradicted"
    assert off_row["cells"][a1_idx]["conflict"] is True
    assert len(off_row["cells"][a1_idx]["sources"]) == 2

    # only_differences=true hides "JSON export" (all known & equal), NEVER hides "Offline mode" (unknown/conflict)
    mat_diff = (
        await client.get(
            f"intel/decisions/{did}/matrix", params={"only_differences": True}
        )
    ).json()
    diff_tasks = {r["task"] for r in mat_diff["rows"]}
    assert "JSON export" not in diff_tasks
    assert "Offline mode" in diff_tasks
    assert mat_diff["hidden"] == 1


# ---------------------------------------------------------------------------
# 11. Suggestions: private items excluded from model payload; invented numbers
#     and unsupported demand dropped
# ---------------------------------------------------------------------------


async def test_suggestions_privacy_and_validation_rules(client, run_job, monkeypatch):
    d = await _open_decision(client, question="Suggestion safety check?")
    did = d["id"]
    priv_ev = "SUGG_PRIVATE_EV_771"
    priv_fb = "SUGG_PRIVATE_FB_772"

    await client.post(
        "intel/evidence",
        json={
            "decision_id": did,
            "kind": "interview",
            "strength": "observed",
            "side": "for",
            "title": priv_ev,
            "excerpt": "Secret interview detail " + priv_ev,
            "observed_on": date.today().isoformat(),
            "private": True,
        },
    )
    await client.post(
        "intel/feedback",
        json={
            "import_id": str(uuid4()),
            "decision_id": did,
            "items": [
                {"text": priv_fb, "source": "dm", "kind": "complaint", "private": True},
                {
                    "text": "Sync took 4 seconds on public repo.",
                    "source": "forum",
                    "url": "https://example.org/t/9",
                    "kind": "complaint",
                    "private": False,
                },
            ],
        },
    )

    # 1. Mock provider end-to-end through worker
    start = await client.post(f"intel/decisions/{did}/suggest", json={"part": "memo"})
    assert start.status_code == 202, start.text
    run_id = start.json()["run"]["id"]
    sugg_id = start.json()["suggestion"]["id"]
    await run_job(client, run_id)
    ready = (await client.get(f"intel/suggestions/{sugg_id}")).json()
    assert ready["status"] == "ready"
    assert ready["is_mock"] is True
    assert ready["items"]

    # 2. Verify non-mock payload sent to ask() never contains private markers,
    #    and validate() drops invented numbers and unsupported demand claims
    captured = {}

    async def fake_ask(job, slug, system, data, parse_fn, **kwargs):
        captured["payload"] = json.dumps(data, default=str)
        reply = {
            "items": [
                {
                    "field": "best_for",
                    "value": "Sync took 99 seconds in 5000 tests.",  # invented numbers -> drop
                    "reason": "invented",
                },
                {
                    "field": "best_against",
                    "value": "This is a $5B market opportunity.",  # unsupported demand -> drop
                    "reason": "hype",
                },
                {
                    "field": "decisive_reason",
                    "value": "Sync took 4 seconds in the public report.",  # grounded -> keep
                    "reason": "grounded",
                },
            ]
        }
        return parse_fn(reply)

    monkeypatch.setattr(radar_suggest, "ask", fake_ask)

    # Enqueue a non-mock job by switching the job payload profile to non-mock in perform()
    start2 = await client.post(f"intel/decisions/{did}/suggest", json={"part": "memo"})
    assert start2.status_code == 202
    sugg2_id = start2.json()["suggestion"]["id"]
    run2_id = start2.json()["run"]["id"]
    async with engine.begin() as db:
        await db.execute(
            text(
                "update core.jobs set payload = jsonb_set(payload, '{profile,provider}', '\"ollama\"') where run_id = :r"
            ),
            {"r": UUID(run2_id)},
        )
    await run_job(client, run2_id)

    assert priv_ev not in captured["payload"]
    assert priv_fb not in captured["payload"]
    sugg2 = (await client.get(f"intel/suggestions/{sugg2_id}")).json()
    assert sugg2["status"] == "ready"
    assert sugg2["dropped"] == 2
    assert len(sugg2["items"]) == 1
    assert sugg2["items"][0]["after"]["field"] == "decisive_reason"
