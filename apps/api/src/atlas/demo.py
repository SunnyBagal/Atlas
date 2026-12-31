"""Only remove untouched seeded data. Preserve owner revisions and all run history."""

import asyncio

from atlas.agents.lens.datasets import Upload, add
from atlas.core.db import ROOT, engine, execute, first

DEMO_ID = "1cd1c3c7-b647-4d1b-985d-086944474042"


async def seed_demo(db):
    fixture = ROOT / "Atlas_build/fixtures/paired.jsonl"
    if not fixture.exists():
        return
    inserted = await first(
        db,
        """insert into eval.datasets(id,name,origin,is_demo,notes)
        values(:id,'Paired replay tutorial','synthetic',true,'Five synthetic cases') on conflict do nothing returning id""",
        id=DEMO_ID,
    )
    if inserted:
        await add(
            db,
            DEMO_ID,
            Upload(format="jsonl", content=fixture.read_text()),
            "Synthetic tutorial",
        )


async def reset():
    async with engine.begin() as db:
        await execute(
            db,
            """delete from eval.datasets where id=:id and is_demo
        and not exists(select 1 from eval.dataset_versions v left join eval.runs r on r.version_id=v.id where v.dataset_id=:id and (v.number>1 or r.id is not null))""",
            id=DEMO_ID,
        )
        await seed_demo(db)
    await engine.dispose()


if __name__ == "__main__":
    asyncio.run(reset())
