"""Shared isolation fixtures for Phase 4 independent acceptance tests.

Uses only ATLAS_DB / ATLAS_TEST_DB = atlas_test_agy4, redirects artifact storage
into tmp_path, disables model discovery network calls, and never touches the
owner's database or repositories.
"""

from pathlib import Path

import pytest

from atlas import worker
from atlas.core import discovery, records
from atlas.core.db import engine
from atlas.core.jobs import claim


@pytest.fixture(autouse=True)
def isolated_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    async def unavailable():
        return None, set(), False

    monkeypatch.setattr(discovery, "inventory", unavailable)
    monkeypatch.setattr(records, "DATA", tmp_path / "data")
    (tmp_path / "data").mkdir(parents=True, exist_ok=True)


async def run_worker_job(client, run_id: str, expected: str = "succeeded") -> dict:
    """Execute one queued worker job in-process and assert its terminal status."""
    async with engine.begin() as db:
        job = await claim(db)
    assert job is not None, "Expected a queued job in core.jobs"
    assert str(job["run_id"]) == str(run_id)
    await worker.process(job)
    resp = await client.get(f"runs/{run_id}")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == expected, data
    return data


@pytest.fixture
def run_job():
    return run_worker_job
