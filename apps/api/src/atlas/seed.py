import asyncio
import os
import secrets

from atlas.agents.forge.curriculum import import_curriculum
from atlas.agents.manifests import MANIFESTS, manifest
from atlas.core.auth import digest
from atlas.core.db import DATA, ROOT, WORKSPACE, encode, engine, execute, first
from atlas.core.models import Preferences
from atlas.core.settings import PROVIDERS, installed
from atlas.demo import seed_demo


def token_file():
    DATA.mkdir(mode=0o700, exist_ok=True)
    path = DATA / "token"
    if not path.exists():
        with os.fdopen(
            os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w"
        ) as out:
            out.write(secrets.token_urlsafe(40))
    path.chmod(0o600)


async def seed(db):
    await execute(db, "select pg_advisory_xact_lock(101)")
    await execute(
        db,
        "insert into core.workspaces values(:id,'Atlas') on conflict do nothing",
        id=WORKSPACE,
    )
    await execute(
        db, "insert into core.profiles(name) values('Sunny') on conflict do nothing"
    )
    await execute(
        db,
        "insert into core.preferences(settings) values(:s) on conflict do nothing",
        s=Preferences.model_validate({}).model_dump_json(exclude={"version"}),
    )
    for i, slug in enumerate(MANIFESTS, 1):
        prompt = next((ROOT / "Atlas_build/runtime").glob(f"{i:02}-*.md")).read_text()
        h = digest(prompt)
        old = await first(
            db,
            "select version,hash from core.prompt_versions where agent=:s order by version desc limit 1",
            s=slug,
        )
        v = 1 if not old else old["version"] + int(old["hash"] != h)
        data = dict(**manifest(slug), prompt={"version": v, "hash": h})
        await execute(
            db,
            "insert into core.agents(slug,manifest) values(:s,:m) on conflict(slug) do update set manifest=excluded.manifest",
            s=slug,
            m=encode(data),
        )
        await execute(
            db,
            "insert into core.prompt_versions(agent,version,hash,body) values(:s,:v,:h,:b) on conflict do nothing",
            s=slug,
            v=v,
            h=h,
            b=prompt,
        )
    for id, (_, _, key) in PROVIDERS.items():
        await execute(
            db,
            "insert into core.providers(id,enabled) values(:id,:e) on conflict do nothing",
            id=id,
            e=key is None,
        )
    available = await installed() or []
    for p in ("fast", "balanced", "reasoning", "local", "embedding", "judge"):
        model = next(
            (
                m["id"]
                for m in available
                if (m["kind"] == "embedding") == (p == "embedding")
            ),
            None,
        )
        await execute(
            db,
            "insert into core.model_profiles(profile,provider,model,temperature,max_tokens) values(:p,:provider,:m,0.2,2048) on conflict do nothing",
            p=p,
            provider="ollama" if model else "mock",
            m=model or "mock",
        )

    await import_curriculum(db)


async def main():
    token_file()
    async with engine.begin() as db:
        await seed(db)
        await seed_demo(db)
    await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
