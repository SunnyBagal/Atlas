"""Shared reads and writes of the intel schema.

Every write locks its decision first, so that locks, counts and undo never race.
"""

import secrets
from datetime import date
from typing import Any, NoReturn
from uuid import UUID

from fastapi import HTTPException

from atlas.core.db import check, conflict, encode, execute, first, one, rows
from atlas.core.jobs import audit
from atlas.core.models import Input

from . import rules
from .matrix import same

type Row = dict[str, Any]
JSON = {"estimate", "data", "before", "body", "basis", "items"}


def refuse(status: int, code: str, message: str, details: Any = None) -> NoReturn:
    raise HTTPException(status, {"code": code, "message": message, "details": details})


async def today(db) -> date:
    """The owner's calendar day, not the server's."""
    row = await one(
        db,
        "select (now() at time zone (settings->>'time_zone'))::date d from core.preferences",
    )
    return row["d"]


async def secret(db) -> str:
    """Made once in this database. It never leaves it."""
    await execute(
        db,
        "insert into intel.keys(secret) values(:s) on conflict do nothing",
        s=secrets.token_hex(32),
    )
    return (await one(db, "select secret from intel.keys"))["secret"]


def _params(data: Row) -> Row:
    return {k: encode(v) if k in JSON and v is not None else v for k, v in data.items()}


async def insert(db, table: str, data: Row) -> Row:
    return await one(
        db,
        f"insert into intel.{table}({','.join(data)}) values({','.join(':' + k for k in data)}) returning *",
        **_params(data),
    )


async def insert_many(db, table: str, data: list[Row]) -> None:
    from sqlalchemy import text

    if data:
        names = list(data[0])
        await db.execute(
            text(
                f"insert into intel.{table}({','.join(names)}) values({','.join(':' + k for k in names)})"
            ),
            [_params(d) for d in data],
        )


async def update(db, table: str, id: UUID, data: Row) -> Row:
    columns = "".join(f"{k}=:{k}," for k in data)
    return await one(
        db,
        f"update intel.{table} set {columns}version=version+1 where id=:i returning *",
        i=id,
        **_params(data),
    )


async def own(db, decision_id: UUID) -> Row:
    return await one(
        db, "select * from intel.decisions where id=:i for update", i=decision_id
    )


async def owned(
    db, table: str, id: UUID, version: int | None = None
) -> tuple[Row, Row]:
    """(the decision, the record), both locked, the decision first."""
    found = await one(db, f"select decision_id from intel.{table} where id=:i", i=id)
    decision = await own(db, found["decision_id"])
    record = await one(db, f"select * from intel.{table} where id=:i for update", i=id)
    if version is not None:
        check(version, record["version"])
    return decision, record


def sent(body: Input) -> Row:
    """Only the fields that the request names."""
    return body.model_dump(exclude_unset=True, exclude={"version"})


async def log(db, action: str, kind: str, id: UUID) -> None:
    """Activity is read outside RADAR, so it holds no text of a decision."""
    await audit(db, action, kind, id, f"RADAR {kind.replace('_', ' ')} {action}")


async def remember(db, decision_id: UUID, action: str, text: str, **data) -> None:
    await insert(
        db,
        "decision_history",
        {"decision_id": decision_id, "action": action, "data": data | {"text": text}},
    )


async def lock_hypothesis(db, decision: Row) -> None:
    """Evidence may not shape the hypothesis, so the first piece of it locks it."""
    if decision["hypothesis_locked_at"]:
        return
    if not decision["hypothesis"].strip():
        conflict(
            "Write down what you expect before you add evidence", "hypothesis_missing"
        )
    await execute(
        db,
        "update intel.decisions set hypothesis_locked_at=now(),version=version+1 where id=:i",
        i=decision["id"],
    )
    await remember(db, decision["id"], "hypothesis_locked", decision["hypothesis"])


# Counts


def counted(records: int, origins: int, asked: list[Any] | None) -> Row:
    """`asked` holds (group, of) of every import that is counted."""
    asked = asked or []
    groups = {(same(g), n) for g, n in asked}
    denominator = None
    if len(groups) == 1 and asked[0][1] and origins <= asked[0][1]:
        denominator = {"n": origins, "of": asked[0][1], "group": asked[0][0]}
    return {"records": records, "origins": origins, "denominator": denominator}


async def asked_of(db, decision_id: UUID) -> dict[UUID, tuple[str | None, int | None]]:
    return {
        r["id"]: (r["asked_group"], r["asked_of"])
        for r in await rows(
            db,
            "select id,asked_group,asked_of from intel.feedback_imports where decision_id=:d order by created_at,id",
            d=decision_id,
        )
    }


def count_items(items: list[Row], asked: dict) -> Row:
    used = {i["import_id"] for i in items}
    return counted(
        len(items),
        len({i["origin_id"] for i in items}),
        [a for i, a in asked.items() if i in used],
    )


DECISION = """select d.*,
(select count(*)::int from intel.feedback_items f where f.decision_id=d.id) records,
(select count(distinct origin_id)::int from intel.feedback_items f where f.decision_id=d.id) origins,
(select jsonb_agg(jsonb_build_array(m.asked_group,m.asked_of) order by m.created_at,m.id) from intel.feedback_imports m
  where m.decision_id=d.id and exists(select 1 from intel.feedback_items f where f.import_id=m.id)) asked,
(select count(*)::int from intel.evidence e where e.decision_id=d.id) evidence,
array(select distinct strength from intel.evidence e where e.decision_id=d.id) strengths,
array(select distinct side from intel.evidence e where e.decision_id=d.id) sides,
(select count(*)::int from intel.memos m where m.decision_id=d.id) memos,
(select count(*)::int from intel.trials t where t.decision_id=d.id and t.status='running') running_trials,
(select count(*)::int from intel.changes c where c.decision_id=d.id and c.changes_decision) marked_changes
from intel.decisions d"""


def decision_out(d: Row, day: date) -> Row:
    return d | {
        "user": d["audience"],
        "objective": {k: d[k] for k in ("personal", "learning", "market")},
        "counts": counted(d["records"], d["origins"], d["asked"]),
        "warnings": rules.decision_warnings(d, day),
    }


async def get_decision(db, id: UUID) -> Row:
    return decision_out(
        await one(db, DECISION + " where d.id=:i", i=id), await today(db)
    )


async def members(db, decision_id: UUID, table: str, ids: list[UUID]) -> list[Row]:
    """The records with these IDs. One of another decision is refused."""
    ids = list(dict.fromkeys(ids))
    found = await rows(
        db,
        f"select * from intel.{table} where decision_id=:d and id=any(cast(:ids as uuid[])) order by created_at,id",
        d=decision_id,
        ids=ids,
    )
    if len(found) != len(ids):
        refuse(422, "validation_error", "A record does not belong to this decision")
    return found


async def newest_regrouping(db, decision_id: UUID, target: str) -> Row | None:
    return await first(
        db,
        """select * from intel.regroupings where decision_id=:d and target=:t and not undone
    order by seq desc limit 1""",
        d=decision_id,
        t=target,
    )
