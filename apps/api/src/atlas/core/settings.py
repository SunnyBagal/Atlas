import os
from uuid import uuid5
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from atlas.core.auth import digest
from atlas.core.db import (
    DB,
    WORKSPACE,
    Page,
    check,
    conflict,
    encode,
    execute,
    first,
    one,
    rows,
)
from atlas.core.jobs import audit
from atlas.core.models import Agent, Input, ListPage, Preferences, Profile

router = APIRouter()
OLLAMA = "http://127.0.0.1:11434"
PROVIDERS = {
    "mock": ("Deterministic demo", "in-process", None),
    "ollama": ("Ollama", OLLAMA, None),
    "openai_compatible": (
        "OpenAI compatible",
        os.getenv("OPENAI_BASE_URL", "https://api.openai.com/v1").rstrip("/"),
        "OPENAI_API_KEY",
    ),
    "anthropic": ("Anthropic", "https://api.anthropic.com/v1", "ANTHROPIC_API_KEY"),
}


async def installed():
    try:
        async with httpx.AsyncClient(timeout=2, trust_env=False) as c:
            data = (await c.get(OLLAMA + "/api/tags")).raise_for_status().json()
            return [
                {
                    "id": m["name"],
                    "kind": "embedding" if "embed" in m["name"].lower() else "chat",
                }
                for m in data["models"]
                if not m.get("remote_host")
                and not m["name"].endswith((":cloud", "-cloud"))
            ]
    except (httpx.HTTPError, KeyError, ValueError):
        return None


class Provider(BaseModel):
    id: str
    label: str
    location: str
    configured: bool
    enabled: bool
    reachable: bool | None
    reason: str | None
    destination: str
    models: list[dict[str, str]]


def configured(id):
    _, url, key = PROVIDERS[id]
    if not key:
        return True
    try:
        parsed = httpx.URL(url)
    except httpx.InvalidURL:
        return False
    return bool(
        os.getenv(key)
        and parsed.scheme == "https"
        and parsed.host
        and not (parsed.userinfo or parsed.query or parsed.fragment)
    )


def provider_id(id):
    return uuid5(WORKSPACE, "provider/" + id)


async def allowed(db, id, enabled):
    # Persist only the destination digest. A configuration change needs fresh consent.
    _, url, key = PROVIDERS[id]
    if not enabled or not key:
        return enabled
    latest = await first(
        db,
        "select action,summary from core.activity where entity_kind='provider' and entity_id=:i order by created_at desc limit 1",
        i=provider_id(id),
    )
    return bool(
        latest and latest["action"] == "enabled" and latest["summary"] == digest(url)
    )


async def provider(id, enabled):
    label, url, key = PROVIDERS[id]
    valid = configured(id)
    models = (
        await installed()
        if id == "ollama"
        else ([{"id": "mock", "kind": "chat"}] if not key else [])
    )
    return {
        "id": id,
        "label": label,
        "location": "hosted" if key else "local",
        "configured": valid,
        "enabled": enabled,
        "reachable": None if key else models is not None,
        "reason": "Key or secure endpoint missing"
        if not valid
        else "Ollama offline"
        if models is None
        else None,
        "destination": url if valid or not key else "Not configured",
        "models": models or [],
    }


@router.get("/providers", response_model=ListPage[Provider])
async def providers(db: DB, page: Page):
    return page.page(
        [
            await provider(r["id"], await allowed(db, **r))
            for r in await rows(db, "select id,enabled from core.providers order by id")
        ]
    )


class Toggle(Input):
    enabled: bool


@router.patch("/providers/{id}", response_model=Provider)
async def toggle(id: str, body: Toggle, db: DB):
    if id not in PROVIDERS:
        raise HTTPException(404, "Unknown provider")
    if body.enabled and not configured(id):
        conflict("Provider is not configured")
    await execute(
        db,
        "update core.providers set enabled=:enabled where id=:id",
        id=id,
        enabled=body.enabled,
    )
    await audit(
        db,
        "enabled" if body.enabled else "disabled",
        "provider",
        provider_id(id),
        digest(PROVIDERS[id][1]),
    )
    return await provider(id, body.enabled)


PROFILE = "profile,provider,model,temperature,max_tokens,version"


@router.get("/model-profiles", response_model=ListPage[Profile])
async def profiles(db: DB, page: Page):
    return await page.query(
        db, f"select {PROFILE} from core.model_profiles order by profile"
    )


@router.put("/model-profiles/{profile}", response_model=Profile)
async def update_profile(db: DB, profile: str, body: Profile):
    old = await one(
        db,
        "select version from core.model_profiles where profile=:p for update",
        p=profile,
    )
    check(body.version, old["version"])
    if body.profile and body.profile != profile:
        conflict()
    if profile == "local" and PROVIDERS[body.provider][2]:
        conflict("Local profile requires a local provider")
    return await one(
        db,
        f"update core.model_profiles set provider=:provider,model=:model,temperature=:temperature,max_tokens=:max_tokens,version=version+1 where profile=:p returning {PROFILE}",
        p=profile,
        **body.model_dump(),
    )


async def preferences(db, lock=False):
    r = await one(
        db,
        "select settings,version from core.preferences"
        + (" for update" if lock else ""),
    )
    return dict(**r["settings"], version=r["version"])


@router.get("/preferences", response_model=Preferences)
async def prefs(db: DB):
    return await preferences(db)


class UpdatePrefs(Preferences):
    version: int


@router.patch("/preferences", response_model=Preferences)
async def set_preferences(db: DB, body: UpdatePrefs):
    old = await preferences(db, True)
    check(body.version, old["version"])
    new = old | body.model_dump(exclude_unset=True)
    try:
        ZoneInfo(new["time_zone"])
    except (ZoneInfoNotFoundError, ValueError):
        raise HTTPException(422, "Invalid time zone")
    new.pop("version")
    await execute(
        db, "update core.preferences set version=version+1,settings=:s", s=encode(new)
    )
    return await preferences(db)


@router.get("/agents", response_model=ListPage[Agent])
async def agents(db: DB, page: Page):
    return page.page(
        [
            r["manifest"]
            for r in await rows(
                db, "select manifest from core.agents order by created_at, slug"
            )
        ]
    )


@router.get("/agents/{slug}", response_model=Agent)
async def agent(slug: str, db: DB):
    return (
        await one(db, "select manifest from core.agents where slug=:slug", slug=slug)
    )["manifest"]
