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
from atlas.core.discovery import OLLAMA, refresh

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


async def provider(id, enabled, installed=None):
    label, url, key = PROVIDERS[id]
    valid = configured(id)
    models = (
        installed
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
    inventory = await refresh(db)
    return page.page(
        [
            await provider(r["id"], await allowed(db, **r), inventory)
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
    return await provider(
        id, body.enabled, await refresh(db) if id == "ollama" else None
    )


PROFILE = "profile,provider,model,temperature,max_tokens,version,unconfigured"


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
        f"update core.model_profiles set provider=:provider,model=:model,temperature=:temperature,max_tokens=:max_tokens,version=version+1,unconfigured=false where profile=:p returning {PROFILE}",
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


SETUP = """select a.manifest,r.id revision_id,coalesce(r.prompt,v.body) prompt,
coalesce(r.prompt_version,v.version) prompt_version,r.model_profile,r.tools,r.max_calls,r.max_tokens,r.timeout_s
from """


def _setup(row) -> dict:
    """A revision only narrows the tools: the code decides which ones exist."""
    manifest = row["manifest"]
    if row["revision_id"]:
        manifest |= {
            "tools": [t for t in manifest["tools"] if t["name"] in row["tools"]],
            "model_profile": row["model_profile"],
            "budget": {k: row[k] for k in ("max_calls", "max_tokens", "timeout_s")},
            "prompt": {
                "version": row["prompt_version"],
                "hash": digest(row["prompt"]),
            },
        }
    return {k: row[k] for k in ("revision_id", "prompt", "prompt_version")} | {
        "manifest": manifest
    }


async def setup(db, slug: str, revision_id=None) -> dict:
    """What a new run of this agent uses: the revision given, or the active one.
    Without a revision it is the setup in the code."""
    return _setup(
        await one(
            db,
            SETUP
            + """core.agents a
    left join architect.revisions r on r.agent=a.slug and
      case when cast(:r as uuid) is null then r.status='active' else r.id=:r end
    left join lateral (select body,version from core.prompt_versions where agent=a.slug order by version desc limit 1) v on true
    where a.slug=:s""",
            s=slug,
            r=revision_id,
        )
    )


async def pinned(db, run_id) -> dict:
    """What this run started with, whatever has been promoted since."""
    return _setup(
        await one(
            db,
            SETUP
            + """core.runs x join core.agents a on a.slug=x.agent
    left join architect.revisions r on r.id=x.revision_id
    left join core.prompt_versions v on v.agent=x.agent and v.version=x.prompt_version
    where x.id=:i""",
            i=run_id,
        )
    )


@router.get("/agents", response_model=ListPage[Agent])
async def agents(db: DB, page: Page):
    return page.page(
        [
            await agent(r["slug"], db)
            for r in await rows(
                db, "select slug from core.agents order by created_at, slug"
            )
        ]
    )


@router.get("/agents/{slug}", response_model=Agent)
async def agent(slug: str, db: DB):
    return (await setup(db, slug))["manifest"]
