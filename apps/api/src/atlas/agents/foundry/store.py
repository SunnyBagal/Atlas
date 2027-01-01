"""Writes lock the product first, including cross-row state transitions."""

from typing import Any, NoReturn
from uuid import UUID

from fastapi import HTTPException
from pydantic import BaseModel, ValidationError

from atlas.core.db import check, encode, execute, first, one, rows
from atlas.core.jobs import audit

from .models import BuildBriefData, BuildVersion

type Row = dict[str, Any]
JSON = {"body", "estimate", "nodes", "edges", "options", "checklist", "basis", "items"}


def invalid(
    message: str, code: str = "validation_error", details: Any = None, status: int = 422
) -> NoReturn:
    raise HTTPException(status, {"code": code, "message": message, "details": details})


def unique(ids: list) -> None:
    if len(set(ids)) != len(ids):
        invalid("Duplicate identifiers")


def merge[T: BaseModel](model: type[T], old: Row, patch: BuildVersion) -> T:
    check(patch.version, old["version"])
    data = {k: old[k] for k in model.model_fields}
    try:
        return model.model_validate(
            data | patch.model_dump(exclude_unset=True, include=set(model.model_fields))
        )
    except ValidationError:
        invalid("Invalid edit")


def params(data: Row) -> Row:
    return {k: encode(v) if k in JSON and v is not None else v for k, v in data.items()}


async def record(db, table: str, id: UUID, lock: bool = False) -> Row:
    return await one(
        db,
        f"select * from build.{table} where id=:i" + (" for update" if lock else ""),
        i=id,
    )


async def owner(db, table: str, id: UUID) -> Row:
    r = await one(db, f"select product_id from build.{table} where id=:i", i=id)
    return await record(db, "products", r["product_id"], True)


async def insert(db, table: str, data: Row) -> Row:
    return await one(
        db,
        f"insert into build.{table}({','.join(data)}) values({','.join(':' + k for k in data)}) returning *",
        **params(data),
    )


async def update(db, table: str, id: UUID, data: Row) -> Row:
    columns = ",".join(k + "=:" + k for k in data)
    return await one(
        db,
        f"update build.{table} set {columns},version=version+1 where id=:i returning *",
        i=id,
        **params(data),
    )


async def log(db, action: str, kind: str, id: UUID) -> None:
    await audit(db, action, kind, id, f"FOUNDRY {kind.replace('_', ' ')} {action}")


async def brief(db, pid: UUID) -> Row:
    return await first(
        db,
        "select version,body from build.briefs where product_id=:p order by version desc limit 1",
        p=pid,
    ) or {"version": 0, "body": BuildBriefData().model_dump()}


async def diagram(db, pid: UUID) -> Row:
    return await first(
        db,
        "select version,nodes,edges from build.architecture where product_id=:p",
        p=pid,
    ) or {"version": 0, "nodes": [], "edges": []}


WORK = """select w.*,
    array(select d.depends_on from build.dependencies d where d.item_id=w.id order by d.created_at,d.id) depends_on,
    exists(select from build.dependencies d join build.work_items b on b.id=d.depends_on where d.item_id=w.id and b.status<>'done') blocked,
    exists(select from build.dependencies d join build.work_items b on b.id=d.item_id where d.depends_on=w.id and b.milestone_id is distinct from w.milestone_id and b.status<>'cut') external_dependents,
    coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'text',c.text,'kind',c.kind,'evidence_id',c.evidence_id,'state',coalesce(e.result,'open')) order by c.position)
    from build.criteria c left join build.evidence e on e.id=c.evidence_id where c.work_item_id=w.id),'[]') criteria
    from build.work_items w"""


async def tasks(db, pid: UUID) -> list[Row]:
    return await rows(
        db, WORK + " where w.product_id=:p order by w.created_at,w.id", p=pid
    )


def public_work(row: Row) -> Row:
    return {
        k: row[k]
        for k in (
            "id",
            "version",
            "product_id",
            "milestone_id",
            "title",
            "detail",
            "kind",
            "status",
            "priority",
            "estimate",
            "depends_on",
            "criteria",
            "files",
            "component_ids",
            "notes",
        )
    }


async def relate(db, pid: UUID, table: str, ids: list[UUID]) -> None:
    unique(ids)
    if not ids:
        return
    found = await rows(
        db,
        f"select id from build.{table} where product_id=:p and id=any(cast(:ids as uuid[]))",
        p=pid,
        ids=ids,
    )
    if len(found) != len(ids):
        invalid("Reference outside product or no longer available")


async def pin(db, pid: UUID, mid: UUID | None, *, bump: bool = True) -> None:
    """Move the active milestone pointer and status together."""
    if mid:
        await relate(db, pid, "milestones", [mid])
    await execute(
        db,
        "update build.milestones set status='planned',version=version+1 where product_id=:p and status='active' and id is distinct from cast(:m as uuid)",
        p=pid,
        m=mid,
    )
    if mid:
        await execute(
            db,
            "update build.milestones set status='active',version=version+1 where id=:m and status<>'active'",
            m=mid,
        )
    await execute(
        db,
        f"update build.products set active_milestone_id=:m,version=version+{int(bump)} where id=:p and active_milestone_id is distinct from :m",
        p=pid,
        m=mid,
    )


async def current_run(db, run_id: UUID, bound: UUID) -> bool:
    """Core retries copy payloads. Only descendants of the bound run may publish."""
    if run_id == bound:
        return True
    return bool(
        await first(
            db,
            """with recursive chain(id) as (
        select parent_run_id from core.runs where id=:run
        union select r.parent_run_id from core.runs r join chain c on r.id=c.id
    ) select id from chain where id=:bound""",
            run=run_id,
            bound=bound,
        )
    )
