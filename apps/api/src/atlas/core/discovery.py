"""Model probing is fallible. Never replace a known choice on incomplete inventory."""

import asyncio
import os
from urllib.parse import urlsplit

import httpx

from atlas.core.db import execute, first

LOCAL_HOSTS = {"127.0.0.1", "localhost", "::1", "host.docker.internal"}


def local_url(url):
    """Prompts to this provider are labelled local, so it must be this computer."""
    parts = urlsplit(url)
    if parts.scheme != "http" or parts.hostname not in LOCAL_HOSTS:
        raise ValueError("OLLAMA_BASE_URL must point to this computer")
    return url.rstrip("/")


OLLAMA = local_url(os.getenv("OLLAMA_BASE_URL") or "http://127.0.0.1:11434")
DEFAULT_MODELS = {
    "fast": ["llama3.2:3b"],
    "balanced": ["llama3.1:8b", "llama3.2:3b"],
    "local": ["llama3.1:8b", "llama3.2:3b"],
    "judge": ["llama3.1:8b", "llama3.2:3b"],
    "reasoning": ["qwen3:14b", "llama3.1:8b", "llama3.2:3b"],
    "embedding": ["nomic-embed-text:latest", "nomic-embed-text"],
}


async def request(client, path, name=None):
    for attempt in range(2):
        try:
            response = (
                await client.get(path)
                if name is None
                else await client.post(path, json={"model": name})
            )
            return response.raise_for_status().json()
        except (httpx.HTTPError, ValueError):
            if attempt:
                return None
            await asyncio.sleep(0.2)


async def inspect_model(client, tag):
    info = await request(client, "/api/show", tag)
    if (
        not isinstance(info, dict)
        or not isinstance(info.get("modelfile"), str)
        or not isinstance(info.get("details"), dict)
    ):
        return None
    custom = any(
        line.strip().upper().startswith(("SYSTEM ", "ADAPTER ", "MESSAGE "))
        for line in info["modelfile"].splitlines()
    )
    return (
        not custom
        and not info["details"].get("parent_model")
        and not info.get("remote_host")
    )


async def inventory():
    async with httpx.AsyncClient(base_url=OLLAMA, timeout=8, trust_env=False) as client:
        tags = await request(client, "/api/tags")
        if not isinstance(tags, dict) or not isinstance(tags.get("models"), list):
            return None, set(), False
        models = []
        for m in tags["models"]:
            if not isinstance(m, dict) or not isinstance(m.get("name"), str):
                return None, set(), False
            if not m.get("remote_host") and not m["name"].endswith(
                (":cloud", "-cloud")
            ):
                models.append(
                    {
                        "id": m["name"],
                        "kind": "embedding" if "embed" in m["name"].lower() else "chat",
                    }
                )
        candidates = sorted(
            {m["id"] for m in models}
            & {m for order in DEFAULT_MODELS.values() for m in order}
        )
        checks = await asyncio.gather(
            *(inspect_model(client, name) for name in candidates)
        )
        return (
            models,
            {n for n, ok in zip(candidates, checks, strict=True) if ok},
            None not in checks,
        )


async def refresh(db):
    models, verified, complete = await inventory()
    for p, order in DEFAULT_MODELS.items():
        tag = next((m for m in order if m in verified), None)
        await execute(
            db,
            """insert into core.model_profiles(profile,provider,model,temperature,max_tokens,unconfigured)
        values(:p,:provider,:m,0.2,2048,:missing)
        on conflict(profile) do update set provider=excluded.provider,model=excluded.model,unconfigured=excluded.unconfigured
        where core.model_profiles.version=1 and (:complete or (core.model_profiles.unconfigured and not excluded.unconfigured))
        and (core.model_profiles.provider,core.model_profiles.model,core.model_profiles.unconfigured)
        is distinct from (excluded.provider,excluded.model,excluded.unconfigured)""",
            p=p,
            provider="ollama" if tag else "mock",
            m=tag or "mock",
            missing=not tag,
            complete=complete,
        )
    await execute(
        db,
        "update core.providers set discovery_status=:s where id='ollama'",
        s="ok" if complete else "unreachable",
    )
    return models


async def health(db):
    status = await first(
        db, "select discovery_status from core.providers where id='ollama'"
    )
    if status and status["discovery_status"] == "unreachable":
        return {
            "status": "unreachable",
            "detail": "Ollama model discovery is incomplete. Saved choices were preserved. Open Settings to retry.",
        }
    pending = await first(
        db,
        "select string_agg(profile,', ' order by profile) profiles from core.model_profiles where unconfigured",
    )
    if not status or not status["discovery_status"] or pending["profiles"]:
        return {
            "status": "unconfigured",
            "detail": "No model connected for "
            + (pending["profiles"] or "this workspace")
            + ". Open Settings.",
        }
    return {"status": "ok", "detail": "Model profiles configured."}
