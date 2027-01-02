import json
import re

import httpx
import pytest

from atlas.agents.forge.curriculum import key
from atlas.agents.manifests import MANIFESTS
from atlas.core import chat, providers
from atlas.core.chat import PAGES, final_answer, system_prompt
from atlas.core.db import ROOT, encode, engine, execute, one
from atlas.core.jobs import claim
from atlas.core.models import RunResult, Usage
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
    other = await session(client, "lens")
    url = await session(client, "forge")
    body = {"content": "Synthetic demonstration"}
    assert (
        await client.post(
            other,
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


async def test_lens_published_gate(client, monkeypatch):
    from atlas.agents.lens.advice import LensReply, grounded

    url = await session(client, "lens")

    async def wrong(*args):
        return '{"summary":"Ship B","decision":"pass"}', Usage(calls=1)

    monkeypatch.setattr(chat, "complete", wrong)
    turn = await client.post(url, json={"content": "Should we ship B?"})
    await run_next()
    run = (await client.get("runs/" + turn.json()["run"]["id"])).json()
    assert run["usage"]["calls"] == 0 and run["result"]["summary"].startswith(
        "inconclusive"
    )
    assert "No run artifact" in run["result"]["summary"]
    comparison = {
        "id": "synthetic",
        "gate": {"decision": "block", "reasons": ["Critical regression c1"]},
        "counts": {"regressed": 1},
        "candidate_lost": 0,
        "matched": 4,
        "eligible": 5,
    }
    result = grounded(comparison, LensReply(summary="Ship B", decision="pass"))
    assert result.findings[0].evidence_ids == ["synthetic"]
    assert result.summary.startswith("block\nCritical regression c1")
    assert result.uncertainties and "Ship B" not in result.model_dump_json()


async def test_model_defaults(client, monkeypatch):
    from atlas import seed
    from atlas.core import discovery

    async def known():
        return [], {"llama3.2:3b", "llama3.1:8b"}, True

    monkeypatch.setattr(discovery, "inventory", known)
    async with engine.begin() as db:
        await execute(
            db,
            "update core.model_profiles set model='synthetic-custom',version=case when profile='fast' then 2 else 1 end",
        )
        await seed.seed(db)
        assert (
            await one(db, "select model from core.model_profiles where profile='fast'")
        )["model"] == "synthetic-custom"
        assert (
            await one(
                db, "select model from core.model_profiles where profile='balanced'"
            )
        )["model"] == "llama3.1:8b"


async def promote_tool(client, agent, name):
    """A tool in the code is in use only after the owner approved a version with it."""
    used = (await client.get(f"architect/revisions?agent={agent}")).json()["items"][0]
    draft = (
        await client.post(
            "architect/revisions", json={"agent": agent, "from_id": used["id"]}
        )
    ).json()
    url = f"architect/revisions/{draft['id']}"
    edit = {"expected_sha256": draft["sha256"], "tools": [*draft["tools"], name]}
    assert (await client.patch(url, json=edit)).status_code == 200
    reason = {"without_evaluation_reason": "Synthetic test"}
    approval = (await client.post(url + "/request", json=reason)).json()
    decided = await client.post(
        f"approvals/{approval['id']}/decision",
        json={"decision": "approve", "payload_hash": approval["payload_hash"]},
    )
    assert decided.status_code == 200


@pytest.mark.parametrize("name,allowed", [("list_notes", True), ("read_secret", False)])
async def test_plugin_tools_stay_in_scope(client, monkeypatch, name, allowed):
    from fastapi import APIRouter

    from atlas.agents.plugin import Plugin
    from atlas.core.models import Tool

    calls = []

    async def read(id, db):
        calls.append(id)
        return ["Synthetic note"]

    tool = Tool(name="list_notes", description="List notes.")
    plugin = Plugin(
        slug="forge", router=APIRouter(), tools={"list_notes": (tool, read)}
    )
    monkeypatch.setattr(chat, "plugins", lambda: {"forge": plugin})
    url = await session(client, "forge")
    async with engine.begin() as db:
        await execute(
            db,
            """update core.agents set manifest=jsonb_set(manifest::jsonb,'{tools}',
            (manifest->'tools')::jsonb||cast(:t as jsonb)) where slug='forge'""",
            t=json.dumps([tool.model_dump()]),
        )
    await promote_tool(client, "forge", "list_notes")
    replies = iter([json.dumps({"tool": name}), '{"summary":"done"}'])
    seen = []

    async def fake(profile, messages, max_tokens):
        seen.append(messages[-1]["content"])
        return next(replies), Usage(calls=1, input_tokens=10, output_tokens=5)

    monkeypatch.setattr(chat, "complete", fake)
    turn = (await client.post(url, json={"content": "synthetic"})).json()
    await run_next()
    run = (await client.get("runs/" + turn["run"]["id"])).json()
    assert run["status"] == ("succeeded" if allowed else "failed")
    assert calls == ([None] if allowed else [])
    assert ("Synthetic note" in seen[-1]) == allowed


def test_chat_rules_come_after_the_role_and_name_the_other_agents():
    tools = [{"name": "read_tasks", "description": "List tasks."}]
    text = system_prompt("helm", "ROLE", tools)
    assert (
        text.index("ROLE")
        < text.index("The server computes")
        < text.index("# This chat")
    )
    assert (
        "nothing was changed" in text
        and "VECTOR:" in text
        and "HELM (this page):" in text
    )
    # The tools stand next to the sentence that announces them.
    assert text.split("Available tools: ")[1] == encode(tools)
    assert "Available tools" not in system_prompt("forge", "ROLE", [])
    assert '"decision"' in system_prompt("lens", "ROLE", [])


def test_an_extra_field_does_not_lose_the_answer():
    reply = {"summary": "Two tasks fit.", "top_outcomes": [{"title": "x"}], "date": "1"}
    assert final_answer(RunResult, reply).summary == "Two tasks fit."
    for bad in ({}, {"summary": ""}, {"summary": ["a"]}, {"answer": "x"}):
        with pytest.raises(ValueError):
            final_answer(RunResult, bad)


def test_the_built_in_roles_name_no_tools_in_the_chat():
    made_up = r"\b(?:create|propose|update|record|read|run|import|request|save|inspect|link|export|compute|validate|draft|replay|diff|enqueue|summarize|submit|schedule)_[a-z_]+"
    for n, slug in enumerate(MANIFESTS, 1):
        role = next((ROOT / "Atlas_build/runtime").glob(f"{n:02}-*.md")).read_text()
        text = system_prompt(slug, role, [])
        assert re.findall(made_up, text) == [], slug
        assert any(line not in text for line in role.splitlines()), slug
        assert set(PAGES) == set(MANIFESTS)
        # Most of the role is still there.
        assert sum(line in text for line in role.splitlines()) >= 3
