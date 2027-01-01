"""Shared isolation fixtures for Phase 7 final audit tests (T-801).

Uses only ATLAS_DB / ATLAS_TEST_DB = atlas_test_agy8 (at migration 009),
redirects artifact and research file storage into tmp_path, disables live
Ollama discovery, and never touches the owner's database, .data/, or ports.
"""

from pathlib import Path
from uuid import UUID

import pytest
from sqlalchemy import text

from atlas import worker
from atlas.agents.prism import arxiv, reading
from atlas.core import discovery, records
from atlas.core.db import engine
from atlas.core.jobs import claim


@pytest.fixture(autouse=True)
def isolated_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    async def unavailable():
        return None, set(), False

    monkeypatch.setattr(discovery, "inventory", unavailable)
    data_dir = tmp_path / "data"
    data_dir.mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(records, "DATA", data_dir)
    monkeypatch.setattr(arxiv, "DATA", data_dir)
    monkeypatch.setattr(reading, "DATA", data_dir)
    return data_dir


async def run_worker_job(
    client, run_id: str | None = None, expected: str | tuple[str, ...] = "succeeded"
) -> dict:
    """Execute one queued worker job in-process and assert its terminal status."""
    async with engine.begin() as db:
        job = await claim(db)
    assert job is not None, "Expected a queued job in core.jobs"
    if run_id is not None:
        assert str(job["run_id"]) == str(run_id)
    target_id = str(job["run_id"])
    await worker.process(job)
    resp = await client.get(f"runs/{target_id}")
    assert resp.status_code == 200
    data = resp.json()
    allowed = (expected,) if isinstance(expected, str) else expected
    assert data["status"] in allowed, data
    return data


@pytest.fixture
def run_job():
    return run_worker_job


async def approve_approval(client, approval_id: str, decision: str = "approve") -> dict:
    approvals = (await client.get("approvals")).json()["items"]
    item = next(a for a in approvals if a["id"] == approval_id)
    resp = await client.post(
        f"approvals/{approval_id}/decision",
        json={"decision": decision, "payload_hash": item["payload_hash"]},
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


async def expire_approval_in_db(approval_id: str) -> None:
    async with engine.begin() as db:
        await db.execute(
            text(
                "update core.approvals set expires_at = now() - interval '5 minutes' where id = :i"
            ),
            {"i": UUID(approval_id)},
        )


async def create_lens_comparison(
    client,
    run_job,
    *,
    a_config: dict,
    b_config: dict,
    passing: bool = True,
    contract_name: str = "Phase 7 Eval Contract",
) -> dict:
    """Create a locked LENS contract + dataset + replay comparison via the API."""
    import json

    lines = [
        json.dumps(
            {
                "id": f"c{i}",
                "expected": 1,
                "a": 0 if passing else 1,
                "b": 1 if passing else 0,
            }
        )
        for i in range(40)
    ]
    ds_resp = await client.post(
        "eval/datasets",
        json={
            "name": f"DS {contract_name}",
            "origin": "synthetic",
            "format": "jsonl",
            "content": "\n".join(lines),
        },
    )
    assert ds_resp.status_code == 200, ds_resp.text
    ver_id = ds_resp.json()["versions"][0]["id"]

    c_resp = await client.post(
        "eval/contracts",
        json={
            "name": contract_name,
            "max_regressions": 0,
            "critical_case_ids": [],
        },
    )
    assert c_resp.status_code == 200, c_resp.text
    c = c_resp.json()
    locked = await client.post(f"eval/contracts/{c['id']}/lock")
    assert locked.status_code == 200, locked.text

    ev_run = await client.post(
        "eval/runs",
        json={
            "contract_id": c["id"],
            "dataset_version_id": ver_id,
            "a": {"label": "active", "config": a_config},
            "b": {"label": "draft", "config": b_config},
            "kind": "replay",
        },
    )
    assert ev_run.status_code == 202, ev_run.text
    er = ev_run.json()
    await run_job(client, er["run_id"])
    done = (await client.get(f"eval/runs/{er['id']}")).json()
    assert done["comparison_id"] is not None
    cmp = (await client.get(f"eval/comparisons/{done['comparison_id']}")).json()
    return cmp
