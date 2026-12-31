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
    assert (
        await client.post(base + "/report", json={"format": "markdown"})
    ).status_code == 200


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
