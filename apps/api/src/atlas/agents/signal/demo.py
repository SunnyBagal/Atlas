"""A synthetic sample for SIGNAL, always labelled `is_demo`. Never added by itself.

python -m atlas.agents.signal.demo          add the sample
python -m atlas.agents.signal.demo --clear  remove every demo record of SIGNAL
"""

import argparse
import asyncio
from uuid import UUID, uuid5

from atlas.core.db import WORKSPACE, engine, execute, first

from .store import exclusive, insert, save_blocks
from .writing import fingerprint

NOTE = "Demo: the parser failed on long files. We tested 40 files and fixed the buffer."


def key(name: str) -> UUID:
    return uuid5(WORKSPACE, "content-demo/" + name)


async def seed_demo(db) -> None:
    """Safe to repeat: existing demo rows keep the owner's edits."""
    await exclusive(db)
    if await first(db, "select id from content.ideas where id=:i", i=key("idea")):
        return
    await insert(
        db,
        "style_samples",
        {
            "id": key("sample"),
            "is_demo": True,
            "title": "Demo: calm note",
            "text": "I tried a small change today. It did less than I hoped, and I learned why.",
            "approved": True,
        },
        "on conflict(id) do nothing",
    )
    await insert(
        db,
        "ideas",
        {
            "id": key("idea"),
            "is_demo": True,
            "title": "Demo: a parser lesson",
            "note": NOTE,
            "status": "drafting",
        },
    )
    await insert(
        db,
        "idea_sources",
        {
            "idea_id": key("idea"),
            "position": 1,
            "kind": "note",
            "title": "Demo: lab notebook",
        },
    )
    await insert(
        db,
        "drafts",
        {
            "id": key("draft"),
            "is_demo": True,
            "idea_id": key("idea"),
            "format": "post",
            "status": "editing",
            "content_sha256": fingerprint("post", []),
        },
    )
    block = {"id": None, "text": NOTE, "alt_text": None}
    await save_blocks(db, key("draft"), [block], "Demo")


async def clear_demo(db) -> None:
    """Remove only rows labelled demo. An idea that the owner gave a draft stays."""
    await exclusive(db)
    await execute(
        db, "delete from content.drafts where is_demo and status<>'published'"
    )
    await execute(
        db,
        """delete from content.ideas i where is_demo
    and not exists(select 1 from content.drafts d where d.idea_id=i.id)""",
    )
    await execute(db, "delete from content.style_samples where is_demo")


async def main(clear: bool) -> None:
    async with engine.begin() as db:
        await (clear_demo if clear else seed_demo)(db)
    await engine.dispose()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--clear", action="store_true")
    asyncio.run(main(parser.parse_args().clear))
