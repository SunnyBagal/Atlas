import json

from atlas.agents.lens.scoring import ci, gate, score
from atlas.core.db import ROOT, engine, one
from atlas.core.jobs import claim
from atlas.worker import process


async def test_golden(client):
    root = ROOT / "Atlas_build/fixtures"
    content = (root / "paired.jsonl").read_text()
    expected = json.loads((root / "expected.json").read_text())
    data = {
        "name": "Synthetic",
        "origin": "synthetic",
        "format": "jsonl",
        "content": content,
    }
    invalid = data | {
        "content": content
        + '\n{"id":"bad","expected":1,"a":0,"b":1,"b_status":"timeout"}'
    }
    assert (await client.post("eval/datasets", json=invalid)).status_code == 422
    assert not (await client.get("eval/datasets")).json()["items"]
    d = (await client.post("eval/datasets", json=data)).json()
    version = d["versions"][0]["id"]
    c = (
        await client.post(
            "eval/contracts",
            json={
                "name": "Synthetic",
                "max_regressions": 0,
                "critical_case_ids": ["c1"],
            },
        )
    ).json()
    payload = {
        "contract_id": c["id"],
        "dataset_version_id": version,
        "a": {"label": "A", "config": {}},
        "b": {"label": "B", "config": {}},
        "kind": "replay",
    }
    assert (await client.post("eval/runs", json=payload)).status_code == 409
    await client.post(f"eval/contracts/{c['id']}/lock")
    queued = (await client.post("eval/runs", json=payload)).json()
    url = f"eval/runs/{queued['id']}"
    assert (await client.post(url + "/cancel")).json()["status"] == "cancelled"
    assert (await client.post(url + "/resume")).json()["status"] == "queued"
    async with engine.begin() as db:
        j = await claim(db)
    await process(j)
    run = (await client.get(url)).json()
    assert run["status"] == "succeeded"
    id = run["comparison_id"]
    base = "eval/comparisons/" + id
    cmp = (await client.get(base)).json()
    for k in ("counts", "matched", "eligible", "matched_delta_pp"):
        assert cmp[k] == expected[k]
    assert cmp["variants"]["b"]["pass_rate"] == 0.6
    assert cmp["gate"]["decision"] == "block"
    assert cmp["delta_ci"] is None
    assert (
        len((await client.get(base + "/cases?transition=regressed")).json()["items"])
        == 1
    )
    res = await client.post(
        base + "/cases/c1/override",
        json={"variant": "b", "passed": True, "reason": "Synthetic override"},
    )
    assert res.status_code == 200
    after = (await client.get(base)).json()
    assert (
        after["counts"] == expected["counts"]
        and after["adjudicated_counts"]["regressed"] == 0
    )
    blind = (await client.get("eval/reviews/next?comparison_id=" + id)).json()
    assert "swapped" not in blind
    assert (
        "revealed"
        in (
            await client.post("eval/reviews/" + blind["id"], json={"verdict": "tie"})
        ).json()
    )
    report = await client.post(base + "/report", json={"format": "markdown"})
    assert report.status_code == 200
    md = (await client.get("artifacts/" + report.json()["id"] + "/content")).text
    assert "Interval** — not measured" in md and cmp["ci_unavailable_reason"] in md
    assert "original grades" in md and "Case c1 — regressed" in md
    assert "0 percentage points" in md


async def test_splits(client):
    payload = {
        "format": "csv",
        "content": "id,expected,a,b,split,input\na,1,1,0,dev,x\nb,,1,1,holdout,x",
    }
    d = (
        await client.post(
            "eval/datasets", json=payload | {"name": "splits", "origin": "synthetic"}
        )
    ).json()
    v = d["versions"][0]
    assert v["split_leaks"] == 1
    url = f"eval/dataset-versions/{v['id']}/cases"
    assert len((await client.get(url)).json()["items"]) == 1
    assert len((await client.get(url + "?reveal_holdout=true")).json()["items"]) == 2
    async with engine.begin() as db:
        assert (await one(db, "select holdout_exposed_at from eval.dataset_versions"))[
            "holdout_exposed_at"
        ]


async def test_gate_bootstrap(monkeypatch):
    data = [{"id": str(i), "expected": 1, "a": i % 2, "b": 1} for i in range(20)]
    monkeypatch.delenv("BLOOD_EXPERIMENT_LENS", raising=False)
    monkeypatch.delenv("ATLAS_BLOOD_LENS_BIN", raising=False)
    result, meta = await score(data, True, True)
    assert meta["fell_back"]
    assert ci(data, result["transitions"])[0]["groups"] == 20
    c = {"min_matched": 21, "max_regressions": 0, "acceptable_drop_pp": 0}
    assert gate(c, result, 1, [])["decision"] == "block"
    assert gate(c, result, 0, [])["decision"] == "inconclusive"
    assert gate(c | {"min_matched": 20}, result, 0, [])["decision"] == "pass"


async def test_native_scorer(monkeypatch):
    import pytest

    path = ROOT / "experiments/blood/lens/build/lens"
    if not path.exists():
        pytest.skip("Optional Blood binary not built")
    monkeypatch.setenv("ATLAS_BLOOD_LENS_BIN", str(path))
    monkeypatch.delenv("BLOOD_EXPERIMENT_LENS", raising=False)
    fixture = ROOT / "Atlas_build/fixtures"
    items = [
        json.loads(line)
        for line in (fixture / "paired.jsonl").read_text().splitlines()
        if line
    ]
    output, meta = await score(items, True, True)
    assert meta["engine"] == "blood", meta
    assert output == json.loads((fixture / "expected.json").read_text())
    _, fallback = await score(items, True, False)
    assert fallback["engine"] == "python"


async def test_lost_and_excluded(client):
    data = {
        "name": "Synthetic missing outputs",
        "origin": "synthetic",
        "format": "jsonl",
        "content": "\n".join(
            json.dumps(r)
            for r in [
                {"id": "lost", "expected": 1, "a": 1, "b": None, "b_status": "timeout"},
                {"id": "pending", "expected": None, "a": 1, "b": 0},
                {"id": "sealed", "expected": 1, "a": 0, "b": 1, "split": "holdout"},
            ]
        ),
    }
    dataset = (await client.post("eval/datasets", json=data)).json()
    c = (
        await client.post(
            "eval/contracts",
            json={
                "name": "Synthetic",
                "min_matched": 20,
                "critical_case_ids": ["lost"],
            },
        )
    ).json()
    await client.post("eval/contracts/" + c["id"] + "/lock")
    payload = {
        "contract_id": c["id"],
        "dataset_version_id": dataset["versions"][0]["id"],
        "a": {"label": "a", "config": {}},
        "b": {"label": "b", "config": {}},
        "kind": "replay",
    }
    run = (await client.post("eval/runs", json=payload)).json()
    assert run["total"] == 2
    async with engine.begin() as db:
        job = await claim(db)
    await process(job)
    cmp = (await client.get("eval/comparisons")).json()["items"][0]
    assert cmp["matched"] == 0 and cmp["matched_delta_pp"] is None
    assert cmp["gate"]["decision"] == "block"
    assert cmp["candidate_lost"] == cmp["awaiting_reference"] == 1
    assert cmp["variants"]["b"]["conditional_pass_rate"] is None
    assert cmp["variants"]["b"]["timeout"] == 1
    assert cmp["variants"]["b"]["excluded"] == 1


async def test_demo_preserves_import(client):
    from atlas.demo import reset, seed_demo

    async with engine.begin() as db:
        await seed_demo(db)
        await seed_demo(db)
    data = {
        "name": "My synthetic cases",
        "origin": "synthetic",
        "format": "csv",
        "content": "id,expected,a,b\na,1,1,0",
    }
    saved = (await client.post("eval/datasets", json=data)).json()
    await reset()
    datasets = (await client.get("eval/datasets")).json()["items"]
    assert len(datasets) == 2 and sum(d["is_demo"] for d in datasets) == 1
    assert any(d["id"] == saved["id"] for d in datasets)


async def test_markdown_report_readable_and_exact(client, tmp_path, monkeypatch):
    from atlas.core import records

    monkeypatch.setattr(records, "DATA", tmp_path)
    case = "[bad](https://example.org) | <tag>\n# title"
    cases = [
        {"id": case, "expected": 1, "a": 1, "b": 0, "input": "Private input"},
        {"id": "lost", "expected": 1, "a": 1, "b": None, "b_status": "timeout"},
        *[{"id": f"same-{i}", "expected": 1, "a": 1, "b": 1} for i in range(19)],
    ]
    data = {
        "name": "Synthetic checks",
        "origin": "synthetic",
        "format": "jsonl",
        "content": "\n".join(map(json.dumps, cases)),
    }
    d = (await client.post("eval/datasets", json=data)).json()
    v = d["versions"][0]
    c = (
        await client.post(
            "eval/contracts",
            json={
                "name": "Synthetic evaluation",
                "decision": "Is B ready?",
                "max_regressions": 0,
                "decision_rule": "Allow no regression.",
            },
        )
    ).json()
    await client.post(f"eval/contracts/{c['id']}/lock")
    queued = (
        await client.post(
            "eval/runs",
            json={
                "contract_id": c["id"],
                "dataset_version_id": v["id"],
                "a": {"label": "Original", "config": {}},
                "b": {"label": "Candidate", "config": {}},
                "kind": "replay",
            },
        )
    ).json()
    async with engine.begin() as db:
        j = await claim(db)
    await process(j)
    run = (await client.get("eval/runs/" + queued["id"])).json()
    url = "eval/comparisons/" + run["comparison_id"]

    async def download(fmt):
        response = await client.post(url + "/report", json={"format": fmt})
        return (
            await client.get("artifacts/" + response.json()["id"] + "/content")
        ).text

    raw = json.loads(await download("json"))
    assert raw["gate"]["decision"] == "block" and raw["matched_delta_pp"] == -5
    md = await download("markdown")
    assert "Is B ready?" in md and md.index("Is B ready?") < md.index(
        "block"
    ) < md.index("Original")
    assert raw["gate"]["reasons"][0] in md
    assert "Candidate" in md and "21" in md and "20" in md
    assert "-5" in md and "percentage points" in md
    assert str(raw["delta_ci"]["low"]) in md and str(raw["delta_ci"]["high"]) in md
    assert (
        "lost" in md
        and r"\[bad\]" in md
        and "<tag>" not in md
        and "\n# title" not in md
    )
    assert (
        "Private input" not in md
        and "not measured" in md
        and "Allow no regression." in md
    )
    assert "Synthetic checks" in md and v["sha256"] in md and "replay" in md.lower()
    assert (
        raw["configuration_hash"] in md and "~~~" not in md and '"variants":' not in md
    )
