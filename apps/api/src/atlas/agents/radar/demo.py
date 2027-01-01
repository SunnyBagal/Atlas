"""A synthetic sample for RADAR, always labelled `is_demo`. Never added by itself.

python -m atlas.agents.radar.demo          add the sample
python -m atlas.agents.radar.demo --clear  remove every demo decision of RADAR
"""

import argparse
import asyncio
from uuid import UUID, uuid5

from atlas.core.db import WORKSPACE, engine, execute, first

from . import models as m
from . import store as s
from .feedback import add_feedback

QUESTION = "Demo: would a local rewrite tool save time?"
POST = "https://forum.example/demo/1"


def key(name: str) -> UUID:
    return uuid5(WORKSPACE, "intel-demo/" + name)


async def seed_demo(db) -> None:
    """Safe to repeat. Three copies and one report: 4 records, 2 origins."""
    id = key("decision")
    if await first(db, "select id from intel.decisions where id=:i", i=id):
        return
    await s.insert(
        db,
        "decisions",
        {
            "id": id,
            "is_demo": True,
            "question": QUESTION,
            "workaround": "Copy the text into another editor",
            "hypothesis": "It saves an hour a week",
            "personal": 70,
            "learning": 30,
            "market": 0,
            "hours_ceiling": 12,
        },
    )
    for kind, name in (("manual", "Current workaround"), ("nothing", "Do nothing")):
        a = {"id": key(kind), "decision_id": id, "name": name, "kind": kind}
        await s.insert(db, "alternatives", a)
        names = {"decision_id": id, "alternative_id": a["id"], "position": 0}
        await s.insert(
            db, "alternative_names", names | {"name": name, "key": name.casefold()}
        )
    await s.remember(db, id, "opened", QUESTION)
    texts = (
        ("It loses my text", POST),
        (f"It loses my text {POST}", None),
        (f"RT: it loses my text! {POST}", None),
        ("My text was gone after a crash", "https://forum.example/demo/2"),
    )
    items = [
        m.IntelFeedbackInput(
            text=text, url=url, source="Demo forum", kind="complaint", private=False
        )
        for text, url in texts
    ]
    await add_feedback(
        m.IntelImport(import_id=key("import"), decision_id=id, items=items), db
    )


async def clear_demo(db) -> None:
    """Removes only decisions that are labelled demo, with everything in them."""
    demo = "(select id from intel.decisions where is_demo)"
    await execute(db, f"delete from intel.memos where decision_id in {demo}")
    await execute(
        db,
        f"""delete from intel.plan_snapshots where alternative_id in
    (select id from intel.alternatives where decision_id in {demo})""",
    )
    await execute(db, "delete from intel.decisions where is_demo")


async def main(clear: bool) -> None:
    async with engine.begin() as db:
        await (clear_demo if clear else seed_demo)(db)
    await engine.dispose()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--clear", action="store_true")
    asyncio.run(main(parser.parse_args().clear))
