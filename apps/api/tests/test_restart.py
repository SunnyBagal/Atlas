"""Real loopback API + worker interruption on the isolated atlas_test database."""

import asyncio
import os
import socket
import sys
from contextlib import asynccontextmanager

import httpx
import pytest

from atlas.agents.forge.curriculum import key
from atlas.agents.forge.sandbox import SANDBOX
from atlas.core.db import ROOT, engine, one


@asynccontextmanager
async def stack(port, client):
    children = []
    env = os.environ | {"ATLAS_API_PORT": str(port), "ATLAS_DB": os.environ["ATLAS_DB"]}
    try:
        for command in [
            [
                "uvicorn",
                "atlas.main:app",
                "--host",
                "127.0.0.1",
                "--port",
                str(port),
                "--no-access-log",
            ],
            ["atlas.worker"],
        ]:
            children.append(
                await asyncio.create_subprocess_exec(
                    sys.executable, "-m", *command, env=env
                )
            )
        for _ in range(150):
            assert all(c.returncode is None for c in children)
            try:
                if (await client.get("health")).json()["status"] == "ok":
                    break
            except httpx.ConnectError:
                pass
            await asyncio.sleep(0.2)
        else:
            pytest.fail("Startup timeout")
        yield
    finally:
        for c in reversed(children):
            if c.returncode is None:
                c.terminate()
            await asyncio.wait_for(c.wait(), 15)


@pytest.mark.skipif(not SANDBOX.exists(), reason="macOS only")
async def test_restart(client):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    slug = "outcome-report"
    solution = (ROOT / "curriculum/exercises" / slug / "solution.py").read_text()
    # A short delay keeps the run active while shutting down the first worker.
    body = {
        "exercise_id": key("exercise", slug),
        "mode": "submit",
        "code": "import time; time.sleep(1)\n" + solution,
        "no_ai": True,
    }
    async with httpx.AsyncClient(
        base_url=f"http://127.0.0.1:{port}/api/",
        headers={"authorization": client.headers["authorization"]},
        trust_env=False,
    ) as c:
        async with stack(port, c):
            attempt = (
                (await c.post("learn/attempts", json=body)).raise_for_status().json()
            )
            path = f"learn/attempts/{attempt['id']}"
            for _ in range(50):
                if (await c.get(path)).json()["status"] == "running":
                    break
                await asyncio.sleep(0.1)
            else:
                pytest.fail("No active run")
        async with stack(port, c):
            for _ in range(150):
                if (await c.get(path)).json()["status"] == "passed":
                    break
                await asyncio.sleep(0.25)
            else:
                pytest.fail("Lease recovery failed")
            assert len((await c.get("runs")).json()["items"]) == 1
            assert len((await c.get("learn/attempts")).json()["items"]) == 1
        async with engine.begin() as db:
            assert (await one(db, "select attempts from core.jobs"))["attempts"] == 2
            assert (
                await one(
                    db, "select count(*) n from core.run_events where kind='result'"
                )
            )["n"] == 1
