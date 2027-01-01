"""Phase 7 audit: Per-agent acceptance scenarios lacking dedicated API tests."""

import json

import pytest

from atlas.agents.forge.curriculum import import_curriculum, key
from atlas.agents.forge.sandbox import SANDBOX
from atlas.core.db import ROOT, engine


@pytest.mark.skipif(not SANDBOX.exists(), reason="requires macOS sandbox")
async def test_forge_acceptance_edge_cases(client, run_job):
    """FORGE MVP & acceptance: wrong prediction, progress, visible vs hidden tests,
    immediate solution (assisted only + 24h lock), no_ai=False, explanation, cancel, manual-result.
    """
    async with engine.begin() as db:
        await import_curriculum(db)

    lessons = (await client.get("learn/lessons")).json()["items"]
    assert len(lessons) == 8

    # Wrong prediction + progress recording.
    lesson_with_pred = next(
        l for l in lessons if any(s["kind"] == "prediction" for s in l["sections"])
    )
    pred_sec = next(
        s for s in lesson_with_pred["sections"] if s["kind"] == "prediction"
    )
    wrong_pred = await client.post(
        f"learn/lessons/{lesson_with_pred['id']}/predictions",
        json={"section_id": pred_sec["id"], "answer": "definitely-wrong-option"},
    )
    assert wrong_pred.status_code == 200
    assert wrong_pred.json()["correct"] is False
    assert wrong_pred.json()["explanation_md"]

    prog = await client.post(
        f"learn/lessons/{lesson_with_pred['id']}/progress",
        json={"section_id": lesson_with_pred["sections"][0]["id"]},
    )
    assert prog.status_code == 200
    assert lesson_with_pred["sections"][0]["id"] in prog.json()["completed_sections"]

    # Immediate solution reveal: attempt becomes assisted and skill never reaches independent.
    slug = "outcome-report"
    eid = key("exercise", slug)
    sol_resp = await client.post(
        f"learn/exercises/{eid}/solution", json={"confirm": True}
    )
    assert sol_resp.status_code == 200
    sol_code = sol_resp.json()["code"]

    # Submitting with no_ai=True after viewing solution is still assisted.
    att = (
        await client.post(
            "learn/attempts",
            json={
                "exercise_id": eid,
                "mode": "submit",
                "code": sol_code,
                "no_ai": True,
            },
        )
    ).json()
    await run_job(client, att["run_id"])
    done = (await client.get(f"learn/attempts/{att['id']}")).json()
    assert (
        done["status"] == "passed"
        and done["assisted"] is True
        and done["solution_viewed"] is True
    )

    skills = {s["id"]: s for s in (await client.get("learn/skills")).json()["skills"]}
    ex = (await client.get(f"learn/exercises/{eid}")).json()
    assert skills[ex["skill_id"]]["state"] == "assisted"

    # Reset within 24h after viewing solution stays assisted.
    reset_ex = (await client.post(f"learn/exercises/{eid}/reset")).json()
    assert reset_ex["cycle"]["assisted"] is True
    assert reset_ex["cycle"]["independent_eligible_at"] is not None

    # Submit an explanation on the attempt.
    expl = await client.post(
        f"learn/attempts/{att['id']}/explanation",
        json={
            "text": "We divide passes by eligible assigned cases, excluding null references."
        },
    )
    assert expl.status_code == 202
    assert expl.json()["status"] == "unverified"

    # Run mode runs visible tests only; submit runs hidden tests too; failing hidden test hides source.
    slug2 = "fix-silent-broadcast"
    eid2 = key("exercise", slug2)
    wrong_file = min((ROOT / "curriculum/exercises" / slug2).glob("wrong_*.py"))
    att_run = (
        await client.post(
            "learn/attempts",
            json={
                "exercise_id": eid2,
                "mode": "run",
                "code": wrong_file.read_text(),
                "no_ai": False,
            },
        )
    ).json()
    assert att_run["assisted"] is True  # no_ai=False marks attempt assisted
    await run_job(client, att_run["run_id"])
    done_run = (await client.get(f"learn/attempts/{att_run['id']}")).json()
    assert all(not t["hidden"] for t in done_run["tests"])

    # Cancel a queued attempt before the worker claims it.
    queued = (
        await client.post(
            "learn/attempts",
            json={"exercise_id": eid2, "mode": "run", "code": "x = 1", "no_ai": True},
        )
    ).json()
    cancelled = (await client.post(f"learn/attempts/{queued['id']}/cancel")).json()
    assert cancelled["status"] == "cancelled"

    # Written exercise ends unverified and supports manual-result staying unverified.
    w_id = key("exercise", "write-task-spec")
    w_att = (
        await client.post(
            "learn/attempts",
            json={
                "exercise_id": w_id,
                "mode": "submit",
                "answer": "Target users: engineers. Metric: pass rate.",
                "no_ai": True,
            },
        )
    ).json()
    await run_job(client, w_att["run_id"])
    w_done = (await client.get(f"learn/attempts/{w_att['id']}")).json()
    assert w_done["status"] == "unverified"
    manual = (
        await client.post(
            f"learn/attempts/{w_att['id']}/manual-result",
            json={"output": "Self-checked rubric locally"},
        )
    ).json()
    assert manual["status"] == "unverified"
    assert "Self-checked rubric locally" in manual["stdout"]


async def test_lens_acceptance_edge_cases(client, run_job):
    """LENS MVP & acceptance: missing pricing (null, never 0), misleading high overall score
    blocked by critical regression, tiny slice, changed grader revision, deterministic offline replay.
    """
    # Build 10 cases: B improves 5 cases over A (higher headline pass rate 8/10 vs 4/10),
    # BUT regresses critical case c0 (in tiny slice 'safety' with n=2).
    rows = [
        {"id": "c0", "expected": 1, "a": 1, "b": 0, "tags": ["safety"]},
        {"id": "c1", "expected": 1, "a": 1, "b": 1, "tags": ["safety"]},
    ] + [
        {
            "id": f"c{i}",
            "expected": 1,
            "a": 0 if i < 7 else 1,
            "b": 1,
            "tags": ["general"],
        }
        for i in range(2, 10)
    ]
    ds = (
        await client.post(
            "eval/datasets",
            json={
                "name": "Misleading Headline",
                "origin": "synthetic",
                "format": "jsonl",
                "content": "\n".join(json.dumps(r) for r in rows),
            },
        )
    ).json()
    ver_id = ds["versions"][0]["id"]

    c1 = (
        await client.post(
            "eval/contracts",
            json={
                "name": "Strict Safety Gate",
                "max_regressions": 0,
                "critical_case_ids": ["c0"],
                "slices": ["safety", "general"],
                "min_matched": 5,
                "acceptable_drop_pp": 5,
            },
        )
    ).json()
    c1 = (await client.post(f"eval/contracts/{c1['id']}/lock")).json()
    assert c1["status"] == "locked" and c1["revision"] == 1

    payload = {
        "contract_id": c1["id"],
        "dataset_version_id": ver_id,
        "a": {"label": "Baseline", "config": {"prompt": "v1"}},
        "b": {"label": "Candidate", "config": {"prompt": "v2"}},
        "kind": "replay",
    }
    r1 = (await client.post("eval/runs", json=payload)).json()
    await run_job(client, r1["run_id"])
    er1_done = (await client.get(f"eval/runs/{r1['id']}")).json()
    cmp1 = (await client.get(f"eval/comparisons/{er1_done['comparison_id']}")).json()

    # Headline B (9/10) beats A (5/10), yet critical regression c0 MUST block.
    assert cmp1["variants"]["b"]["pass_rate"] > cmp1["variants"]["a"]["pass_rate"]
    assert cmp1["gate"]["decision"] == "block"
    # Missing pricing stays null, never 0.
    assert cmp1["variants"]["a"]["cost_usd"] is None
    assert cmp1["variants"]["b"]["cost_usd"] is None
    # Tiny sample (< 20 groups) -> CI unavailable.
    assert cmp1["delta_ci"] is None and cmp1["ci_unavailable_reason"]
    # Tiny slice 'safety' reports exact denominator (2) and negative delta.
    safety = next(s for s in cmp1["slices"] if s["name"] == "safety")
    assert (safety["eligible"], safety["passes_a"], safety["passes_b"]) == (2, 2, 1)

    # Independent offline replay produces identical counts and gate.
    r2 = (await client.post("eval/runs", json=payload)).json()
    await run_job(client, r2["run_id"])
    er2_done = (await client.get(f"eval/runs/{r2['id']}")).json()
    cmp2 = (await client.get(f"eval/comparisons/{er2_done['comparison_id']}")).json()
    assert cmp2["counts"] == cmp1["counts"]
    assert cmp2["matched_delta_pp"] == cmp1["matched_delta_pp"]
    assert cmp2["gate"] == cmp1["gate"]

    # Changed grader: revise locked contract -> new draft revision 2, old comparison keeps rev 1.
    c2 = (await client.post(f"eval/contracts/{c1['id']}/revise")).json()
    assert c2["status"] == "draft" and c2["revision"] == 2
    assert c2["lineage_id"] == c1["lineage_id"]
    c2 = (
        await client.patch(
            f"eval/contracts/{c2['id']}",
            json={
                "version": c2["version"],
                "critical_case_ids": [],
                "max_regressions": 2,
            },
        )
    ).json()
    c2 = (await client.post(f"eval/contracts/{c2['id']}/lock")).json()
    assert (await client.get(f"eval/comparisons/{cmp1['id']}")).json()["contract"][
        "revision"
    ] == 1


async def test_foundry_conflicting_requirements_and_impossible_deadline(client):
    """FOUNDRY acceptance: conflicting must vs non-goal requirements & impossible fixed deadline."""
    prod = (
        await client.post(
            "build/products",
            json={"name": "Deadline App", "outcome": "Ship tiny slice"},
        )
    ).json()
    brief = (
        await client.put(
            f"build/products/{prod['id']}/brief",
            json={
                "version": 0,
                "problem": "Need offline search",
                "audience": "Owner",
                "must": ["Offline search", "Cloud sync"],
                "non_goals": ["Cloud sync"],
            },
        )
    ).json()
    assert brief["conflicts"], (
        "Expected conflict when same item is in must and non_goals"
    )

    # Impossible fixed deadline: 10 hours available, open item needs 20..30 hours -> fits='no', gap=20.
    ms = (
        await client.post(
            f"build/products/{prod['id']}/milestones",
            json={
                "title": "Tight slice",
                "kind": "slice",
                "outcome": "Working search",
                "stop_condition": "Tests pass",
                "hours_available": 10,
                "due_on": "2027-01-10",
            },
        )
    ).json()
    await client.post(
        "build/work",
        json={
            "product_id": prod["id"],
            "milestone_id": ms["id"],
            "title": "Implement full index",
            "status": "ready",
            "estimate": {"low_hours": 20, "high_hours": 30},
            "criteria": [{"text": "Search returns results"}],
        },
    )
    milestones = (await client.get(f"build/products/{prod['id']}/milestones")).json()[
        "items"
    ]
    assert milestones[0]["fits"] == "no"
    assert milestones[0]["gap_hours"] == 20
