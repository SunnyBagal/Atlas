"""T-311: Independent retest of T-309 (FOUNDRY) and T-310 (SIGNAL).

Exercises:
1. T-310 new number rules: ranges, minus signs, units, invisible characters,
   mixed scripts, and true numbers wrongly refused.
2. T-310 two new DELETE routes (/content/publications/{id} and /content/metrics/{id}):
   shared drafts, changed voice or private/unsure idea before deletion, concurrent
   deletes, calendar slots & experiments referencing the draft, metric rollback,
   and activity privacy.
3. T-309 FOUNDRY fixes: creds/service-account exclusions vs ordinary files,
   mock brief suggestion (no privacy, dropped=0), and repeated brief proposal filtering.
"""

import asyncio
import subprocess
from datetime import date, timedelta
from pathlib import Path

import pytest

from atlas.agents.foundry import repository as repo_fs
from atlas.agents.signal import claims as sig_claims
from atlas.core.db import engine
from atlas.core.records import artifact as create_artifact


async def _make_ready_draft(client, text="Shipped a clean release.", idea_title=None):
    idea = (
        await client.post(
            "content/ideas",
            json={"title": idea_title or f"Idea {text[:20]}", "note": "Note"},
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
                "blocks": [{"text": text, "alt_text": None}],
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
    idea = (await client.get(f"content/ideas/{idea['id']}")).json()
    return idea, ready.json()


# ---------------------------------------------------------------------------
# 1. T-310 Number rules: fresh passing cases + adversarial fault probes
# ---------------------------------------------------------------------------


def test_t310_number_rules_fresh_passing_cases():
    # Ranges & dashes
    assert (
        sig_claims.missing_numbers("Latency was 10 - 20%.", ["Latency was 10% to 20%."])
        == []
    )
    assert (
        sig_claims.missing_numbers(
            "Latency was 10 – 20 %.", ["Latency was 10% to 20%."]
        )
        == []
    )
    assert (
        sig_claims.missing_numbers("Latency was 10 − 20%.", ["Latency was 10% to 20%."])
        == []
    )
    assert (
        sig_claims.missing_numbers("Active 2026 - 2027.", ["Active 2026 to 2027."])
        == []
    )
    assert (
        sig_claims.missing_numbers(
            "Moved from -20 to -5%.", ["Moved from -20% to -5%."]
        )
        == []
    )
    assert (
        sig_claims.missing_numbers("Moved from -20 to 5%.", ["Moved from -20% to 5%."])
        == []
    )
    assert sig_claims.missing_numbers("Delta was minus 20%.", ["Delta was -20%."]) == []
    assert (
        sig_claims.missing_numbers(
            "Delta was negative twenty percent.", ["Delta was -20%."]
        )
        == []
    )

    # Ambiguous dash forms MUST be flagged as mismatch
    assert (
        sig_claims.missing_numbers(
            "Latency changed 10 -20%.", ["Latency changed 10% to 20%."]
        )
        != []
    )
    assert (
        sig_claims.missing_numbers(
            "Latency changed by - 20%.", ["Latency changed by -20%."]
        )
        != []
    )

    # Units: permille, bps, pp never equal %; prefix/per-cent/two-space % equal %
    assert (
        sig_claims.missing_numbers("Error rate was 5‰.", ["Error rate was 5%."]) != []
    )
    assert (
        sig_claims.missing_numbers("Spread moved 50 bps.", ["Spread moved 50%."]) != []
    )
    assert (
        sig_claims.missing_numbers("Accuracy rose 5 pp.", ["Accuracy rose 5%."]) != []
    )
    assert (
        sig_claims.missing_numbers(
            "Accuracy rose 5 percentage points.", ["Accuracy rose 5 pp."]
        )
        == []
    )
    assert sig_claims.missing_numbers("Cut by 40 per cent.", ["Cut by 40%."]) == []
    assert sig_claims.missing_numbers("Cut by %40.", ["Cut by 40%."]) == []
    assert sig_claims.missing_numbers("Cut by 40  %.", ["Cut by 40%."]) == []

    # Invisible chars handled (ZWSP, soft hyphen, BOM)
    assert (
        sig_claims.missing_numbers("Cut by 40\u200b%.", ["Processed 40 files."]) != []
    )
    assert sig_claims.missing_numbers("Cut by 4\u00ad0%.", ["Cut by 40%."]) == []
    assert (
        sig_claims.missing_numbers("Cut by 40\ufeff%.", ["Processed 40 files."]) != []
    )

    # Mixed scripts & Arabic decimal/thousands separators
    assert sig_claims.missing_numbers("Cut by ٤٠٫٥٪.", ["Cut by 40.5%."]) == []
    assert (
        sig_claims.missing_numbers("Served ١٬٠٠٠ users.", ["Served 1000 users."]) == []
    )
    assert sig_claims.missing_numbers("Cut by ४०%.", ["Cut by 40%."]) == []
    assert sig_claims.missing_numbers("Cut by 4٠%.", ["Cut by 40%."]) == []

    # Other numerals & ordinary CJK / chemical formulas not wrongly flagged
    assert sig_claims.missing_numbers("Throughput rose ௧x.", ["No numbers."]) != []
    assert sig_claims.missing_numbers("Throughput rose ፩x.", ["No numbers."]) != []
    assert sig_claims.missing_numbers("Speedup of 10⁴x.", ["Speedup of 10000x."]) != []
    assert sig_claims.missing_numbers("Cut by ½.", ["Cut by ½."]) != []
    assert (
        sig_claims.missing_numbers(
            "一般情况十分稳定，万一失败会重试。", ["No numbers."]
        )
        == []
    )
    assert (
        sig_claims.missing_numbers("Cut CO₂ by 10% per m².", ["Cut CO₂ by 10% per m²."])
        == []
    )


@pytest.mark.parametrize(
    "label,claim_text,source_text,expect_match",
    [
        # Fault 1 (true number wrongly refused): tight percentage range with hyphen or en-dash
        (
            "tight_pct_range_hyphen",
            "Latency dropped 10%-20%.",
            "Latency dropped 10% to 20%.",
            True,
        ),
        (
            "tight_pct_range_endash",
            "Latency dropped 10%–20%.",
            "Latency dropped 10%–20%.",
            True,
        ),
        # Fault 2 (true number wrongly refused + false pass): em-dash clause separator in RANGE
        (
            "em_dash_clause_year_pct",
            "Built in 2026 — 40% faster.",
            "Built in 2026. Latency is 40% faster.",
            True,
        ),
        (
            "em_dash_false_pass",
            "We tested 100 — 50% passed.",
            "100% uptime and 50% drop.",
            False,
        ),
        # Fault 3 (invisible char U+034F CGJ before % drops unit -> false pass against plain 40)
        (
            "cgj_invisible_before_pct",
            "Latency dropped by 40\u034f%.",
            "Processed 40 files.",
            False,
        ),
        # Fault 4 (4 spaces before % drops unit -> false pass against plain 40)
        (
            "four_spaces_before_pct",
            "Latency dropped by 40    %.",
            "Processed 40 files.",
            False,
        ),
        # Fault 5 (currency prefix range $50 to 100 and $-50 wrongly refused)
        (
            "currency_left_to_right",
            "Cost dropped from $50 to 100.",
            "Cost dropped from $50 to $100.",
            True,
        ),
        (
            "currency_minus_after",
            "Balance changed by $-50.",
            "Balance changed by -$50.",
            True,
        ),
    ],
)
def test_t310_number_rules_adversarial_breaks(
    label, claim_text, source_text, expect_match
):
    """Adversarial probes targeting regressions and edge breaks in T-310 number rules."""
    miss = sig_claims.missing_numbers(claim_text, [source_text])
    if expect_match:
        assert miss == [], (
            f"[{label}] True number wrongly refused: {miss!r} for {claim_text!r} vs {source_text!r}"
        )
    else:
        assert miss != [], (
            f"[{label}] False number/unit slipped past: {claim_text!r} vs {source_text!r}"
        )


# ---------------------------------------------------------------------------
# 2. T-310 DELETE /content/publications/{id} and DELETE /content/metrics/{id}
# ---------------------------------------------------------------------------


async def test_delete_publication_shared_draft_calendar_and_experiments(client):
    today_iso = date.today().isoformat()
    canary = "DEL_PUB_TITLE_CANARY_771"
    idea, draft = await _make_ready_draft(
        client, "Clean post with verified text.", idea_title=f"Secret {canary}"
    )
    did = draft["id"]

    # Create calendar slot and experiment referencing / alongside this draft
    slot = (
        await client.post(
            "content/slots",
            json={"date": today_iso, "draft_id": did, "note": "Planned post"},
        )
    ).json()
    assert slot["state"] == "ready"
    exp = (
        await client.post(
            "content/experiments",
            json={
                "hypothesis": "Shorter opening gets more replies",
                "one_change": "Cut first sentence",
                "measure": "Replies / impressions",
                "needed_posts": 5,
            },
        )
    ).json()

    # Cross-post SAME draft to two publications (X + LinkedIn)
    pub_x = (
        await client.post(
            "content/publications",
            json={
                "draft_id": did,
                "platform": "x",
                "url": "https://x.com/qa/status/555000111",
                "published_on": today_iso,
                "text_changed": False,
            },
        )
    ).json()
    pub_li = (
        await client.post(
            "content/publications",
            json={
                "draft_id": did,
                "platform": "linkedin",
                "url": "https://www.linkedin.com/feed/update/urn:li:activity:555000222",
                "published_on": today_iso,
                "text_changed": False,
            },
        )
    ).json()

    # Both publications active -> draft is published, idea is used, calendar slot is published
    assert (await client.get(f"content/drafts/{did}")).json()["status"] == "published"
    assert (await client.get(f"content/ideas/{idea['id']}")).json()["status"] == "used"
    cal_pub = (
        await client.get(f"content/calendar?from={today_iso}&to={today_iso}")
    ).json()
    assert (
        next(s for s in cal_pub["slots"] if s["id"] == slot["id"])["state"]
        == "published"
    )
    assert len(cal_pub["publications"]) == 2

    # Attach metric to pub_x so we confirm CASCADE deletion on pub delete
    m_x = (
        await client.post(
            "content/metrics",
            json={
                "rows": [
                    {
                        "publication_id": pub_x["id"],
                        "measured_on": today_iso,
                        "impressions": 100,
                        "likes": 5,
                        "replies": 1,
                        "reposts": 1,
                        "clicks": 3,
                    }
                ]
            },
        )
    ).json()["items"][0]
    assert "id" in m_x

    # Delete pub_x ONLY -> shared draft MUST stay published, idea stays used, pub_li stays!
    del_x = await client.delete(f"content/publications/{pub_x['id']}")
    assert del_x.status_code == 204
    assert (await client.get(f"content/drafts/{did}")).json()["status"] == "published"
    assert (await client.get(f"content/ideas/{idea['id']}")).json()["status"] == "used"
    # Metric of pub_x cascaded -> deleting it now is 404
    assert (await client.delete(f"content/metrics/{m_x['id']}")).status_code == 404

    # Delete pub_li (the last publication of this draft) -> draft returns to ready, idea returns to drafting, slot returns to ready!
    del_li = await client.delete(f"content/publications/{pub_li['id']}")
    assert del_li.status_code == 204
    d_after = (await client.get(f"content/drafts/{did}")).json()
    assert d_after["status"] == "ready"
    assert d_after["ready_sha256"] == pub_li["approved_sha256"]
    assert (await client.get(f"content/drafts/{did}/export")).status_code == 200
    assert (await client.get(f"content/ideas/{idea['id']}")).json()[
        "status"
    ] == "drafting"

    cal_after = (
        await client.get(f"content/calendar?from={today_iso}&to={today_iso}")
    ).json()
    assert (
        next(s for s in cal_after["slots"] if s["id"] == slot["id"])["state"] == "ready"
    )
    assert cal_after["publications"] == []

    # Experiment remains intact and readable
    exps = (await client.get("content/experiments")).json()["items"]
    assert any(e["id"] == exp["id"] for e in exps)

    # Activity never leaks private/idea title
    act = (await client.get("activity")).text
    assert canary not in act


async def test_delete_publication_after_voice_or_privacy_change_clears_ready(client):
    today_iso = date.today().isoformat()

    # Case A: Voice x_limit lowered AFTER publication -> deleting publication puts draft in editing, NOT ready!
    _, d1 = await _make_ready_draft(
        client, "A forty character post for voice limit test."
    )
    slot1 = (
        await client.post(
            "content/slots",
            json={"date": today_iso, "draft_id": d1["id"], "note": "s1"},
        )
    ).json()
    pub1 = (
        await client.post(
            "content/publications",
            json={
                "draft_id": d1["id"],
                "platform": "x",
                "url": "https://x.com/qa/status/555000333",
                "published_on": today_iso,
                "text_changed": False,
            },
        )
    ).json()
    voice = (await client.get("content/voice")).json()
    assert (
        await client.put(
            "content/voice", json={"version": voice["version"], "x_limit": 20}
        )
    ).status_code == 200

    assert (
        await client.delete(f"content/publications/{pub1['id']}")
    ).status_code == 204
    d1_now = (await client.get(f"content/drafts/{d1['id']}")).json()
    assert d1_now["status"] == "editing"
    assert d1_now["ready_sha256"] is None
    assert any(f["kind"] == "over_limit" and f["blocking"] for f in d1_now["flags"])
    assert (await client.get(f"content/drafts/{d1['id']}/export")).status_code == 409
    cal1 = (
        await client.get(f"content/calendar?from={today_iso}&to={today_iso}")
    ).json()
    assert (
        next(s for s in cal1["slots"] if s["id"] == slot1["id"])["state"] == "editing"
    )

    # Restore x_limit to 280
    voice = (await client.get("content/voice")).json()
    await client.put(
        "content/voice", json={"version": voice["version"], "x_limit": 280}
    )

    # Case B: Idea flipped to private AFTER publication -> deleting publication puts draft in editing, NOT ready!
    idea2, d2 = await _make_ready_draft(client, "Clean post before privacy flip.")
    pub2 = (
        await client.post(
            "content/publications",
            json={
                "draft_id": d2["id"],
                "platform": "x",
                "url": "https://x.com/qa/status/555000444",
                "published_on": today_iso,
                "text_changed": False,
            },
        )
    ).json()
    idea2 = (await client.get(f"content/ideas/{idea2['id']}")).json()
    r_priv = await client.patch(
        f"content/ideas/{idea2['id']}",
        json={"version": idea2["version"], "privacy": "private"},
    )
    assert r_priv.status_code == 200

    assert (
        await client.delete(f"content/publications/{pub2['id']}")
    ).status_code == 204
    d2_now = (await client.get(f"content/drafts/{d2['id']}")).json()
    assert d2_now["status"] == "editing"
    assert d2_now["ready_sha256"] is None
    assert (await client.get(f"content/drafts/{d2['id']}/export")).status_code == 409

    # Case C: Idea artifact source removed WHILE published, THEN publication deleted!
    async with engine.begin() as db:
        art = await create_artifact(
            db, "signal", "note", "Bench", "Measured 12 ms.", None
        )
    art_id = str(art["id"])
    idea3 = (
        await client.post(
            "content/ideas",
            json={
                "title": "Artifact source removal while published",
                "note": "Check stale on unpublish",
                "sources": [
                    {"kind": "artifact", "title": "Bench", "artifact_id": art_id}
                ],
            },
        )
    ).json()
    idea3 = (
        await client.patch(
            f"content/ideas/{idea3['id']}",
            json={
                "version": idea3["version"],
                "privacy": "ok_to_publish",
                "sources": [
                    {
                        "id": idea3["sources"][0]["id"],
                        "kind": "artifact",
                        "title": "Bench",
                        "artifact_id": art_id,
                        "private": False,
                    }
                ],
            },
        )
    ).json()
    d3 = (
        await client.post(
            "content/drafts",
            json={
                "format": "post",
                "idea_id": idea3["id"],
                "blocks": [{"text": "Measured 12 ms.", "alt_text": None}],
            },
        )
    ).json()
    d3 = (
        await client.patch(
            f"content/claims/{d3['claims'][0]['id']}",
            json={
                "kind": "measured",
                "status": "confirmed",
                "source": {"artifact_id": art_id},
            },
        )
    ).json()
    d3 = (
        await client.post(
            f"content/drafts/{d3['id']}/ready", json={"version": d3["version"]}
        )
    ).json()
    pub3 = (
        await client.post(
            "content/publications",
            json={
                "draft_id": d3["id"],
                "platform": "x",
                "url": "https://x.com/qa/status/555000555",
                "published_on": today_iso,
                "text_changed": False,
            },
        )
    ).json()
    # Now mark the idea's source private again while published, then delete publication -> MUST NOT become ready!
    idea3 = (await client.get(f"content/ideas/{idea3['id']}")).json()
    assert (
        await client.patch(
            f"content/ideas/{idea3['id']}",
            json={
                "version": idea3["version"],
                "sources": [
                    {
                        "id": idea3["sources"][0]["id"],
                        "kind": "artifact",
                        "title": "Bench",
                        "artifact_id": art_id,
                        "private": True,
                    }
                ],
            },
        )
    ).status_code == 200
    assert (
        await client.delete(f"content/publications/{pub3['id']}")
    ).status_code == 204
    d3_now = (await client.get(f"content/drafts/{d3['id']}")).json()
    assert d3_now["status"] == "editing"
    assert d3_now["ready_sha256"] is None
    assert any(f["kind"] == "private_source" and f["blocking"] for f in d3_now["flags"])


async def test_delete_metrics_rollback_and_concurrent_deletes(client):
    d_minus2 = (date.today() - timedelta(days=2)).isoformat()
    d_minus1 = (date.today() - timedelta(days=1)).isoformat()
    today_iso = date.today().isoformat()

    pub = (
        await client.post(
            "content/publications",
            json={
                "draft_id": None,
                "platform": "x",
                "url": "https://x.com/qa/status/555000666",
                "published_on": d_minus2,
                "text_changed": False,
            },
        )
    ).json()

    saved = (
        await client.post(
            "content/metrics",
            json={
                "rows": [
                    {
                        "publication_id": pub["id"],
                        "measured_on": d_minus1,
                        "impressions": 100,
                        "likes": 10,
                        "replies": 0,
                        "reposts": 0,
                        "clicks": 0,
                    },
                    {
                        "publication_id": pub["id"],
                        "measured_on": today_iso,
                        "impressions": 200,
                        "likes": 40,
                        "replies": 0,
                        "reposts": 0,
                        "clicks": 0,
                    },
                ]
            },
        )
    ).json()["items"]
    m1 = next(m for m in saved if m["measured_on"] == d_minus1)
    m2 = next(m for m in saved if m["measured_on"] == today_iso)

    # Latest is m2 (40/200 = 0.20)
    an0 = (await client.get("content/analytics")).json()
    row0 = next(p for p in an0["posts"] if p["publication"]["id"] == pub["id"])
    assert row0["latest"]["id"] == m2["id"]
    assert row0["engagement"] == {
        "value": pytest.approx(0.2),
        "numerator": 40,
        "denominator": 200,
    }

    # Concurrent double delete on m2 -> [204, 404]
    r_a, r_b = await asyncio.gather(
        client.delete(f"content/metrics/{m2['id']}"),
        client.delete(f"content/metrics/{m2['id']}"),
    )
    assert sorted([r_a.status_code, r_b.status_code]) == [204, 404]

    # Analytics rolls back to m1 (10/100 = 0.10)!
    an1 = (await client.get("content/analytics")).json()
    row1 = next(p for p in an1["posts"] if p["publication"]["id"] == pub["id"])
    assert row1["latest"]["id"] == m1["id"]
    assert row1["engagement"] == {
        "value": pytest.approx(0.1),
        "numerator": 10,
        "denominator": 100,
    }

    # Re-inserting today's metric now succeeds (no stale duplicate)
    re_add = await client.post(
        "content/metrics",
        json={
            "rows": [
                {
                    "publication_id": pub["id"],
                    "measured_on": today_iso,
                    "impressions": 250,
                    "likes": 25,
                    "replies": 0,
                    "reposts": 0,
                    "clicks": 0,
                }
            ]
        },
    )
    assert re_add.status_code == 200
    m2_new = re_add.json()["items"][0]

    # Delete m2_new AND m1 -> analytics becomes unknown (None, NEVER 0)
    assert (await client.delete(f"content/metrics/{m2_new['id']}")).status_code == 204
    assert (await client.delete(f"content/metrics/{m1['id']}")).status_code == 204
    an2 = (await client.get("content/analytics")).json()
    row2 = next(p for p in an2["posts"] if p["publication"]["id"] == pub["id"])
    assert row2["latest"] is None
    assert row2["engagement"] == {"value": None, "numerator": None, "denominator": None}

    # Concurrent double delete on publication -> [204, 404]
    p_a, p_b = await asyncio.gather(
        client.delete(f"content/publications/{pub['id']}"),
        client.delete(f"content/publications/{pub['id']}"),
    )
    assert sorted([p_a.status_code, p_b.status_code]) == [204, 404]


# ---------------------------------------------------------------------------
# 3. T-309 FOUNDRY fixes retest (creds, mock brief without privacy, repeat filter)
# ---------------------------------------------------------------------------


def _init_t309_repo(repo: Path, fake_home: Path) -> None:
    repo.mkdir()
    env = {
        "PATH": "/usr/bin:/bin",
        "HOME": str(fake_home),
        "GIT_CONFIG_NOSYSTEM": "1",
        "GIT_CONFIG_GLOBAL": "/dev/null",
        "GIT_AUTHOR_NAME": "QA",
        "GIT_AUTHOR_EMAIL": "qa@example.invalid",
        "GIT_COMMITTER_NAME": "QA",
        "GIT_COMMITTER_EMAIL": "qa@example.invalid",
    }
    subprocess.run(
        ["/usr/bin/git", "init", "-b", "main"],
        cwd=repo,
        env=env,
        check=True,
        capture_output=True,
    )
    (repo / "creds.json").write_text('{"token":"short"}\n')
    (repo / "serviceAccountKey.json").write_text('{"type":"service"}\n')
    (repo / "credits.json").write_text('{"author":"qa"}\n')
    subprocess.run(
        ["/usr/bin/git", "add", "-A"],
        cwd=repo,
        env=env,
        check=True,
        capture_output=True,
    )
    subprocess.run(
        ["/usr/bin/git", "commit", "-m", "init"],
        cwd=repo,
        env=env,
        check=True,
        capture_output=True,
    )


async def test_t309_foundry_creds_and_brief_suggestions(
    client, tmp_path, monkeypatch, run_job
):
    # 1. Credential filenames excluded vs ordinary files kept
    for blocked in (
        "creds.json",
        "aws-cred.yaml",
        "serviceAccountKey.json",
        "svc-acct.yaml",
    ):
        assert repo_fs.private_name(blocked) is True, blocked
    for allowed in (
        "credits.py",
        "sacred.md",
        "credits.json",
        "customer-service-accounting.json",
    ):
        assert repo_fs.private_name(allowed) is False, allowed

    # Verify live scan excludes creds.json & serviceAccountKey.json while indexing credits.json
    fake_home = (tmp_path / "home").resolve()
    fake_home.mkdir()
    monkeypatch.setenv("HOME", str(fake_home))
    repo = fake_home / "t309_repo"
    _init_t309_repo(repo, fake_home)

    prod = (
        await client.post(
            "build/products", json={"name": "T309 Product", "outcome": "Verify fixes"}
        )
    ).json()
    rid = (
        await client.post(
            "build/repos", json={"product_id": prod["id"], "path": str(repo)}
        )
    ).json()["id"]
    scan = await client.post(f"build/repos/{rid}/scan")
    assert scan.status_code == 202
    await run_job(client, scan.json()["run"]["id"], expected="succeeded")
    indexed = {
        f["path"]
        for f in (await client.get(f"build/repos/{rid}/files")).json()["items"]
    }
    assert "credits.json" in indexed
    assert "creds.json" not in indexed
    assert "serviceAccountKey.json" not in indexed

    # 2. Mock brief suggestion: 3 items, dropped=0, no privacy proposal
    s1 = await client.post(
        f"build/products/{prod['id']}/suggest", json={"part": "brief"}
    )
    assert s1.status_code == 202
    await run_job(client, s1.json()["run"]["id"], expected="succeeded")
    sug = (
        await client.get(f"build/suggestions/{s1.json()['suggestion']['id']}")
    ).json()
    assert len(sug["items"]) == 3
    assert sug["dropped"] == 0
    assert all(i["after"].get("field") != "privacy" for i in sug["items"])

    # 3. Accept all 3 items + fill decision_reason with the exact mock fallback -> next mock brief suggestion proposes nothing new and fails cleanly!
    for item in sug["items"]:
        assert (
            await client.post(
                f"build/suggestions/{sug['id']}/items/{item['id']}",
                json={"decision": "accept"},
            )
        ).status_code == 200
    brief = (await client.get(f"build/products/{prod['id']}/brief")).json()
    assert (
        await client.put(
            f"build/products/{prod['id']}/brief",
            json={
                "version": brief["version"],
                "decision_reason": "Revisit after one observed trial with a pilot user.",
            },
        )
    ).status_code == 200
    s2 = await client.post(
        f"build/products/{prod['id']}/suggest", json={"part": "brief"}
    )
    assert s2.status_code == 202
    await run_job(client, s2.json()["run"]["id"], expected="failed")
    sug2 = (
        await client.get(f"build/suggestions/{s2.json()['suggestion']['id']}")
    ).json()
    assert sug2["status"] == "failed"
    assert sug2["dropped"] == 0
    assert sug2["reason"] == "The model proposed nothing new."
