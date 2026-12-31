import httpx
import pytest

from atlas.core import discovery
from atlas.core.db import engine, execute, one
from atlas.core.providers import complete
from atlas.seed import seed


async def model(db):
    return await one(
        db,
        "select model,provider,unconfigured from core.model_profiles where profile='balanced'",
    )


async def test_preserve_and_recover(client, monkeypatch):
    async def offline():
        return None, set(), False

    async def partial():
        return [], {"llama3.2:3b"}, False

    async def healthy():
        return (
            [],
            {"llama3.1:8b", "llama3.2:3b", "qwen3:14b", "nomic-embed-text:latest"},
            True,
        )

    async with engine.begin() as db:
        await execute(db, "delete from core.model_profiles")
        monkeypatch.setattr(discovery, "inventory", offline)
        await seed(db)
        unconfigured = await model(db)
        assert unconfigured["unconfigured"]
        reply, _ = await complete(unconfigured, [], 10)
        assert "No model is connected" in reply
        monkeypatch.setattr(discovery, "inventory", healthy)
        await seed(db)
        configured = await model(db)
        assert configured["model"] == "llama3.1:8b"
        for probe in (offline, partial):
            monkeypatch.setattr(discovery, "inventory", probe)
            await seed(db)
            assert await model(db) == configured
    assert (await client.get("health")).json()["models"]["status"] == "unreachable"
    monkeypatch.setattr(discovery, "inventory", healthy)
    assert (await client.get("providers")).status_code == 200
    assert (await client.get("health")).json()["models"]["status"] == "ok"


@pytest.mark.parametrize("fail", ["/api/tags", "/api/show"])
async def test_slow_retries(monkeypatch, fail):
    calls = []

    def respond(request):
        path = request.url.path
        calls.append(path)
        if path == fail and calls.count(path) == 1:
            raise httpx.ReadTimeout("Synthetic slowdown")
        if path == "/api/tags":
            return httpx.Response(
                200,
                json={"models": [{"name": "llama3.1:8b"}, {"name": "custom:latest"}]},
            )
        return httpx.Response(
            200, json={"details": {"parent_model": ""}, "modelfile": "FROM base"}
        )

    cls = httpx.AsyncClient
    monkeypatch.setattr(
        httpx,
        "AsyncClient",
        lambda **kw: cls(transport=httpx.MockTransport(respond), **kw),
    )
    _, verified, complete_probe = await discovery.inventory()
    assert complete_probe and verified == {"llama3.1:8b"} and calls.count(fail) == 2


def test_local_provider_address():
    assert discovery.local_url("http://host.docker.internal:11434/").endswith("11434")
    for url in ("http://example.com:11434", "http://127.0.0.1@example.com", "x"):
        with pytest.raises(ValueError):
            discovery.local_url(url)
