import pytest
from fastapi import HTTPException

from atlas import worker
from atlas.core.db import engine, execute, one
from atlas.core.jobs import claim, enqueue
from atlas.core.records import artifact, read_artifact, retrieve


async def test_session(client):
    assert (await client.get("agents", headers={"Host": "bad.test"})).status_code == 403
    assert len((await client.get("agents")).json()["items"]) == 9
    token = client.headers.pop("authorization")[7:]
    assert (await client.get("agents")).status_code == 401
    assert (await client.post("session", json={"token": token})).status_code == 403
    client.headers["origin"] = "http://localhost:8000"
    auth = await client.post("session", json={"token": token})
    assert "HttpOnly" in auth.headers["set-cookie"]
    assert (await client.patch("preferences", json={"version": 1})).status_code == 403
    client.headers["X-CSRF-Token"] = auth.json()["csrf_token"]
    assert (
        await client.patch("preferences", json={"version": 1, "theme": "light"})
    ).json()["version"] == 2
    assert (await client.patch("preferences", json={"version": 1})).status_code == 409
    for url in [
        "home",
        "providers",
        "model-profiles",
        "usage",
        "search?q=x",
        "notifications",
        "activity",
        "artifacts",
        "runs",
        "handoffs",
        "approvals",
        "memories",
    ]:
        assert (await client.get(url)).status_code == 200
    assert (await client.delete("session")).status_code == 204
    assert (await client.get("session")).status_code == 401


async def test_approval(client):
    async with engine.begin() as db:
        a = await artifact(db, "forge", "test", "Synthetic", "sample", None, demo=True)
        with pytest.raises(HTTPException):
            await read_artifact(db, a["id"], "vector")
    body = {
        "to": "vector",
        "artifact_ids": [str(a["id"])],
        "intent": "review",
        "expected_output": "feedback",
    }
    h = {"Idempotency-Key": "one"}
    post = await client.post("handoffs", json=body, headers=h)
    assert post.status_code == 200
    assert (await client.post("handoffs", json=body, headers=h)).json() == post.json()
    assert (
        await client.post("handoffs", json=body | {"note": "new"}, headers=h)
    ).status_code == 409
    assert (
        await client.post("handoffs", json=body | {"hop_count": 2})
    ).status_code == 409
    approval = (await client.get("approvals")).json()["items"][0]
    url = f"approvals/{approval['id']}/decision"
    assert (
        await client.post(url, json={"decision": "approve", "payload_hash": "bad"})
    ).status_code == 409
    assert (
        await client.post(
            url, json={"decision": "approve", "payload_hash": approval["payload_hash"]}
        )
    ).status_code == 200
    await client.post(
        "memories",
        json={
            "kind": "semantic",
            "subject": "test",
            "claim": "synthetic",
            "allowed_agents": ["forge"],
        },
    )
    async with engine.begin() as db:
        assert (await read_artifact(db, a["id"], "vector"))[0] == b"sample"
        with pytest.raises(HTTPException):
            await read_artifact(db, a["id"], "signal")
        assert len(await retrieve(db, "forge")) == 1
        assert not await retrieve(db, "vector")


async def test_stale_cancel_timeout_sse(client, monkeypatch):
    async with engine.begin() as db:
        r = await enqueue(db, "forge", "test", "synthetic", {})
        stale = await claim(db)
        await execute(db, "update core.jobs set lease_until=now()-interval '1 hour'")
        job = await claim(db)
        assert job["attempts"] == 2 and not await worker.valid(db, stale)
    url = f"runs/{r['id']}"
    assert (await client.post(url + "/cancel")).json()["status"] == "cancelled"
    sse = await client.get(url + "/events", headers={"Last-Event-ID": "1"})
    assert "id: 1\n" not in sse.text and "cancelled" in sse.text

    async def timeout(job):
        raise TimeoutError()

    monkeypatch.setattr(worker, "dispatch", timeout)
    async with engine.begin() as db:
        await enqueue(db, "forge", "test", "synthetic", {})
        j = await claim(db)
    await worker.process(j)
    async with engine.begin() as db:
        assert (
            await one(db, "select error from core.runs where id=:id", id=j["run_id"])
        )["error"]["code"] == "timeout"
