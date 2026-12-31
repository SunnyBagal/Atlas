"""Shared reads and writes of the chief schema."""

from datetime import date, datetime
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from pydantic import ValidationError

from atlas.core.db import check, encode, execute, now, one
from atlas.core.settings import preferences

from .models import merge

LIVE = "('inbox','open','blocked')"
SUMMARY = "t.id,t.title,t.status,t.finish_condition,t.estimate_minutes,t.due_on,t.project_id,t.pinned,t.private,t.is_demo"
TASK = (
    SUMMARY
    + """,t.version,t.notes,t.blocked_reason,t.goal_id,t.completed_at,t.completion_evidence,
    (select coalesce(sum(minutes),0)::int from chief.time_entries e where e.task_id=t.id) actual_minutes,
    array(select depends_on_id from chief.task_dependencies d where d.task_id=t.id order by 1) depends_on,
    case when t.source_agent is not null then jsonb_build_object('agent',t.source_agent,'kind',t.source_kind,
      'external_id',t.source_external_id,'href',t.source_href) end source"""
)
JSON = {"evidence", "options", "criteria"}


async def zone(db) -> ZoneInfo:
    return ZoneInfo((await preferences(db))["time_zone"])


def local(at: datetime, tz: ZoneInfo) -> date:
    return at.astimezone(tz).date()


async def today(db) -> date:
    return local(now(), await zone(db))


async def get_task(db, id: UUID | str) -> dict[str, Any]:
    return await one(db, f"select {TASK} from chief.tasks t where t.id=:id", id=id)


def values(data: dict[str, Any]) -> dict[str, Any]:
    return {k: encode(v) if k in JSON else v for k, v in data.items()}


async def insert(db, table: str, data: dict[str, Any], more: str = "") -> Any:
    data = values(data)
    result = await execute(
        db,
        f"insert into chief.{table}({','.join(data)}) values({','.join(':' + k for k in data)}) {more} returning id",
        **data,
    )
    return result.scalar_one_or_none()


async def lock(db, table: str, id: UUID, version: int | None = None) -> dict[str, Any]:
    row = await one(db, f"select * from chief.{table} where id=:id for update", id=id)
    if version is not None:
        check(version, row["version"])
    return row


async def update(db, table: str, id: UUID, data: dict[str, Any]) -> None:
    data = values(data)
    await execute(
        db,
        f"update chief.{table} set {','.join(k + '=:' + k for k in data)},version=version+1 where id=:id",
        id=id,
        **data,
    )


def revised(model, old, patch) -> dict[str, Any]:
    try:
        return merge(model, old, patch)
    except ValidationError as exc:
        first = exc.errors()[0]
        where = ".".join(map(str, first["loc"]))
        message = first["msg"].removeprefix("Value error, ")
        raise HTTPException(422, f"{where}: {message}" if where else message)


def named(kind: str, row: dict[str, Any]) -> str:
    """Name for the activity log. Private titles never leave their own record."""
    if row.get("private"):
        return f"A private {kind}"
    return f'{kind.capitalize()} "{row["title"]}"'
