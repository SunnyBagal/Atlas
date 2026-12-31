"""A synthetic sample week, always labelled `is_demo`. Never added by itself.

python -m atlas.agents.helm.demo          add the week that contains today
python -m atlas.agents.helm.demo --clear  remove every demo record of HELM
"""

import argparse
import asyncio
from datetime import datetime, time, timedelta
from uuid import uuid5

from atlas.core.db import WORKSPACE, engine, execute

from .store import insert, today, zone

TABLES = ("tasks", "commitments", "projects", "goals", "decisions")


def key(name: str) -> str:
    return str(uuid5(WORKSPACE, "chief-demo/" + name))


async def seed_demo(db) -> None:
    """Safe to repeat: existing demo rows keep the owner's edits."""
    tz = await zone(db)
    day = await today(db)
    monday = day - timedelta(days=day.weekday())

    async def add(table, name, **data):
        await insert(
            db,
            table,
            {"id": key(name), "is_demo": True} | data,
            "on conflict(id) do nothing",
        )

    await add(
        "goals",
        "goal",
        title="Demo: finish one model evaluation",
        why="Sample goal",
        measure="One report that another person can repeat",
        target_on=monday + timedelta(days=20),
        impact=3,
    )
    await add("projects", "project", title="Demo: evaluation", goal_id=key("goal"))
    for name, title, finish, size, due in (
        ("data", "Demo: label 50 cases", "50 cases have a label", 60, 2),
        ("train", "Demo: train the baseline", "One run is saved", 90, 4),
        ("report", "Demo: write the report", "The report has results", 60, 6),
        ("polish", "Demo: polish the charts", "Charts have titles", 45, None),
    ):
        await add(
            "tasks",
            name,
            title=title,
            finish_condition=finish,
            status="open",
            estimate_minutes=size,
            due_on=None if due is None else monday + timedelta(days=due),
            project_id=None if name == "polish" else key("project"),
        )
    await execute(
        db,
        "insert into chief.task_dependencies(task_id,depends_on_id) values(:a,:b) on conflict do nothing",
        a=key("report"),
        b=key("train"),
    )
    start = datetime.combine(monday + timedelta(days=2), time(11), tz)
    await add(
        "commitments",
        "call",
        title="Demo: weekly call",
        start_at=start,
        end_at=start + timedelta(minutes=30),
    )


async def clear_demo(db) -> None:
    """Remove only rows labelled demo. The owner's own records stay."""
    for table in TABLES:
        await execute(db, f"delete from chief.{table} where is_demo")


async def main(clear: bool) -> None:
    async with engine.begin() as db:
        await (clear_demo if clear else seed_demo)(db)
    await engine.dispose()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--clear", action="store_true")
    asyncio.run(main(parser.parse_args().clear))
