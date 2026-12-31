import json
import os
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated, Any
from uuid import UUID, uuid4

from fastapi import Depends, HTTPException, Query
from sqlalchemy import text
from sqlalchemy.engine import URL
from sqlalchemy.ext.asyncio import AsyncConnection, create_async_engine

ROOT = Path(__file__).resolve().parents[5]
DATA = Path(os.getenv("ATLAS_DATA", ROOT / ".data"))
WORKSPACE = UUID("240e6276-4ed8-4821-910b-1c75c3b117a4")


def url():
    if os.getenv("ATLAS_DATABASE_URL"):
        return os.environ["ATLAS_DATABASE_URL"]
    password = DATA / "db-password"
    return URL.create(
        "postgresql+asyncpg",
        username="atlas",
        password=password.read_text().strip() if password.exists() else None,
        host="127.0.0.1",
        port=5433,
        database=os.getenv("ATLAS_DB", "atlas"),
    )


engine = create_async_engine(url(), pool_pre_ping=True, hide_parameters=True)


async def transaction():
    async with engine.begin() as conn:
        yield conn


DB = Annotated[AsyncConnection, Depends(transaction, scope="function")]


def now():
    return datetime.now(UTC)


def uid():
    return str(uuid4())


def encode(obj):
    return json.dumps(
        obj,
        sort_keys=True,
        default=str,
        ensure_ascii=False,
        allow_nan=False,
        separators=(",", ":"),
    )


async def execute(db, sql, **params):
    return await db.execute(text(sql), params)


async def rows(db, sql, **params) -> list[dict[str, Any]]:
    return [dict(r) for r in (await execute(db, sql, **params)).mappings()]


async def first(db, sql, **params) -> Any:
    return next(iter(await rows(db, sql, **params)), None)


async def one(db, sql, **params) -> dict[str, Any]:
    result = await first(db, sql, **params)
    if result is None:
        raise HTTPException(404, "Record not found")
    return result


def conflict(message="Invalid state", code="invalid_state"):
    raise HTTPException(409, {"code": code, "message": message})


def check(version, current):
    if version != current:
        conflict("Record has changed", "version_conflict")


class Pagination:
    def __init__(
        self, limit: int = Query(100, ge=1, le=1000), cursor: int = Query(0, ge=0)
    ):
        self.limit = limit
        self.offset = cursor

    def page(self, items):
        end = self.offset + self.limit
        return {
            "items": items[self.offset : end],
            "next_cursor": str(end) if len(items) > end else None,
        }

    async def query(self, db, sql, **params):
        items = await rows(
            db,
            sql + " LIMIT :lim OFFSET :off",
            lim=self.limit + 1,
            off=self.offset,
            **params,
        )
        return {
            "items": items[: self.limit],
            "next_cursor": str(self.offset + self.limit)
            if len(items) > self.limit
            else None,
        }


Page = Annotated[Pagination, Depends()]
