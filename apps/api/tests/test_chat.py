import json

import httpx
import pytest

from atlas.agents.forge.curriculum import key
from atlas.core import chat, providers
from atlas.core.db import engine, execute, one
from atlas.core.jobs import claim
from atlas.core.models import Usage
from atlas.worker import process


async def session(client, slug):
    await client.put(
        "model-profiles/balanced",
        json={"provider": "mock", "model": "mock", "version": 1},
    )
    id = (await client.post(f"agents/{slug}/sessions")).json()["id"]
    return f"sessions/{id}/messages"


async def run_next():
    async with engine.begin() as db:
        job = await claim(db)
    await process(job)


async def test_chat(client):
    url = await session(client, "vector")
    body = {"content": "Synthetic demonstration"}
    assert (
        await client.post(
            url,
            json=body
            | {
                "context": {"kind": "exercise", "id": key("exercise", "outcome-report")}
            },
        )
    ).status_code == 403
    h = {"Idempotency-Key": "turn"}
    first = await client.post(url, json=body, headers=h)
    assert first.status_code == 202
    assert (await client.post(url, json=body, headers=h)).json() == first.json()
    async with engine.begin() as db:
        old = await claim(db)
        await execute(db, "update core.jobs set lease_until=now()-interval '1 second'")
    await engine.dispose()
    await run_next()
    await process(old)
    msgs = (await client.get(url)).json()["items"]
    assert len(msgs) == 2 and "Mock response" in msgs[-1]["content"]
    run = "runs/" + first.json()["run"]["id"]
    assert (await client.get(run)).json()["status"] == "succeeded"
    assert (await client.get(run + "/events")).text.count("event: result") == 1
    assert (await client.post(run + "/retry")).json()["parent_run_id"] == first.json()[
        "run"
    ]["id"]


async def test_tool_loop(client, monkeypatch):
    url = await session(client, "forge")
    responses = iter(
        [
            '{"tool":"read_skill_graph"}',
            "malformed",
            '<think>private</think>{"summary":"ok"}',
        ]
    )

    async def fake(profile, messages, max_tokens):
        return next(responses), Usage(calls=1, input_tokens=100, output_tokens=20)

    monkeypatch.setattr(chat, "complete", fake)
    turn = await client.post(url, json={"content": "synthetic"})
    await run_next()
    run = "runs/" + turn.json()["run"]["id"]
    assert (await client.get(run)).json()["usage"]["calls"] == 3
    sse = (await client.get(run + "/events")).text
    assert "private" not in sse and "event: tool" in sse and "event: result" in sse
    with pytest.raises(ValueError):
        providers.parse_reply('{"summary":"<think>hidden"}')


async def test_unconfigured(client, monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    assert (
        await client.patch("providers/anthropic", json={"enabled": True})
    ).status_code == 409
    async with engine.begin() as db:
        assert not (
            await one(db, "select enabled from core.providers where id='anthropic'")
        )["enabled"]


@pytest.mark.parametrize("provider", ["ollama", "openai_compatible", "anthropic"])
async def test_adapters(monkeypatch, provider):
    def respond(request):
        body = json.loads(request.content)
        assert body["model"] == "synthetic"
        if provider == "ollama":
            data = {
                "message": {"thinking": "private", "content": "ok"},
                "prompt_eval_count": 1,
                "eval_count": 2,
            }
        elif provider == "anthropic":
            data = {
                "usage": {"input_tokens": 1, "output_tokens": 2},
                "content": [
                    {"type": "thinking", "thinking": "private"},
                    {"type": "text", "text": "ok"},
                ],
            }
        else:
            data = {
                "choices": [{"message": {"content": "ok", "reasoning": "private"}}],
                "usage": {"prompt_tokens": 1, "completion_tokens": 2},
            }
        return httpx.Response(200, json=data)

    cls = httpx.AsyncClient
    monkeypatch.setenv("OPENAI_API_KEY", "synthetic")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "synthetic")
    monkeypatch.setattr(
        httpx,
        "AsyncClient",
        lambda **kw: cls(transport=httpx.MockTransport(respond), **kw),
    )
    raw, usage = await providers.complete(
        {"provider": provider, "model": "synthetic"},
        [{"role": "system", "content": "synthetic"}],
        42,
    )
    assert raw == "ok" and usage.output_tokens == 2


async def test_destination_consent(client, monkeypatch):
    from atlas.core.settings import PROVIDERS

    monkeypatch.setenv("OPENAI_API_KEY", "synthetic")
    provider = "openai_compatible"
    label, _url, key_name = PROVIDERS[provider]
    monkeypatch.setitem(
        PROVIDERS, provider, (label, "https://one.invalid/v1", key_name)
    )
    assert (await client.patch("providers/" + provider, json={"enabled": True})).json()[
        "enabled"
    ]
    monkeypatch.setitem(
        PROVIDERS, provider, (label, "https://two.invalid/v1", key_name)
    )
    listings = (await client.get("providers")).json()["items"]
    assert not next(p for p in listings if p["id"] == provider)["enabled"]
