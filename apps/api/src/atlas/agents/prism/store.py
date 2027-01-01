"""Research storage. SQL identifiers here are internal constants or validated model fields."""

from typing import Never
from uuid import UUID

from fastapi import HTTPException
from pydantic import ValidationError

from atlas.core.db import check, conflict, encode, execute, one, rows
from atlas.core.jobs import audit

from .rules import Row


def invalid(message: str) -> Never:
    raise HTTPException(422, message)


def select_fields(model, row):
    return {k: row[k] for k in model.model_fields}


def edited(model, old, body):
    data = select_fields(model, old) | body.model_dump(
        exclude_unset=True, include=set(model.model_fields)
    )
    try:
        return model.model_validate(data).model_dump()
    except ValidationError:
        invalid("Check the required fields.")


def parameters(data):
    return {
        k: encode(v)
        if k in ("observations", "items", "candidates", "triage", "basis")
        and isinstance(v, (dict, list))
        else v
        for k, v in data.items()
    }


async def insert(db, table, **data):
    columns = ",".join(data)
    bindings = ",".join(":" + key for key in data)
    return await one(
        db,
        f"insert into research.{table} ({columns}) values ({bindings}) returning *",
        **parameters(data),
    )


async def update(db, table, key, **data):
    values = ",".join(f"{k}=:{k}" for k in data)
    return await one(
        db,
        f"update research.{table} set {values} where id=:key returning *",
        key=key,
        **parameters(data),
    )


async def lock(db, table, key, version=None):
    row = await one(
        db, f"select * from research.{table} where id=:id for update", id=key
    )
    if version is not None:
        check(version, row["version"])
    return row


async def log(db, kind, key, action="updated"):
    await audit(db, action, kind, key, f"PRISM {kind.replace('_', ' ')} {action}")


async def remove(db, table, key, kind):
    await one(db, f"delete from research.{table} where id=:id returning id", id=key)
    await log(db, kind, key, "deleted")


async def catalog(db):
    # Also protects absent rows during duplicate checks.
    await execute(db, "select pg_advisory_xact_lock(401)")


async def paper_refs(db, ids):
    refs = await rows(
        db,
        "select * from research.papers where id=any(cast(:ids as uuid[])) and merged_into is null order by id for key share",
        ids=ids,
    )
    if len(refs) != len(set(ids)):
        invalid("Choose papers in the library.")
    return refs


async def link(db, kind, key, ids):
    table = {
        "collection": "collection_items",
        "note": "note_papers",
        "experiment": "experiment_papers",
    }[kind]
    await paper_refs(db, ids)
    await execute(db, f"delete from research.{table} where {kind}_id=:key", key=key)
    await execute(
        db,
        f"insert into research.{table}({kind}_id,paper_id) select :key,unnest(cast(:ids as uuid[]))",
        key=key,
        ids=list(set(ids)),
    )


def state(status):
    if status in ("failed", "cancelled"):
        return "failed"
    return "ready" if status == "succeeded" else "running"


PARENT = """join research.papers orig on orig.id=v.paper_id
join research.papers p on p.id=coalesce(orig.merged_into,orig.id)"""
ACCESS = """case when exists(select from research.passages x where x.version_id=v.id and not x.is_abstract) then 'full_text'
when exists(select from research.passages x where x.version_id=v.id) then 'abstract_only' else 'metadata_only' end"""


async def editions(db, ids) -> dict[UUID, list[Row]]:
    result: dict[UUID, list[Row]] = {i: [] for i in ids}
    for v in await rows(
        db,
        f"""select v.*,p.id owner,orig.title,p.id<>orig.id merged,r.status,{ACCESS} access
        from research.versions v {PARENT} left join core.runs r on r.id=v.run_id
        where p.id=any(cast(:ids as uuid[])) order by v.created_at desc,v.id""",
        ids=ids,
    ):
        v["merged_from"] = {"title": v["title"]} if v["merged"] else None
        v["file"] = bool(v["sha256"])
        v["extraction"] = None
        if v["run_id"]:
            status = state(v["status"])
            v["extraction"] = {
                "status": status,
                "run_id": v["run_id"],
                "reason": v["failure"]
                or ("Extraction did not finish." if status == "failed" else None),
            }
        result[v["owner"]].append(v)
    return result


async def edition(db, pid, vid=None):
    versions = (await editions(db, [pid]))[pid]
    if vid is None and versions:
        return next(
            (v for v in versions if v["access"] != "metadata_only"), versions[0]
        )
    for v in versions:
        if v["id"] == vid:
            return v
    raise HTTPException(404, "Paper version not found.")


async def visible(db, pid, write=False):
    return await one(
        db,
        "select * from research.papers where id=:id and merged_into is null"
        + (" for update" if write else ""),
        id=pid,
    )


async def spans(db, links):
    from .rules import quote

    found = {
        r["id"]: r["text"]
        for r in await rows(
            db,
            "select id,text from research.passages where id=any(cast(:ids as uuid[])) for key share",
            ids=list({e.passage_id for e in links}),
        )
    }
    for e in links:
        try:
            quote(found[e.passage_id], e.start, e.end)
        except (ValueError, KeyError):
            invalid("Choose an exact range inside a stored passage.")


QUOTE = """e.passage_id,e.start_pos as start,e.end_pos as "end",p.id paper_id,
case when orig.id=p.id then p.title else orig.title end paper_title,
v.id version_id,g.page,g.section,substring(g.text from e.start_pos+1 for e.end_pos-e.start_pos) quote"""
ANCHOR = f"""join research.passages g on g.id=e.passage_id join research.versions v on v.id=g.version_id {PARENT}"""

# The generic retry endpoint creates a new core run. Only its direct failed
# parent may relinquish the corresponding PRISM record, never a successful run.
RETRY_TARGETS = {
    "paper_extract": ("versions", "version_id"),
    "paper_search": ("searches", "search_id"),
    "prism_suggest": ("suggestions", "id"),
}


async def bind_run(db, kind, payload, run_id):
    table, field = RETRY_TARGETS[kind]
    key = payload[field]
    row = await one(
        db,
        f"""select t.run_id,old.status,r.parent_run_id from research.{table} t
    join core.runs old on old.id=t.run_id join core.runs r on r.id=:run
    where t.id=:id and r.kind=old.kind and old.kind=:kind for update of t""",
        id=key,
        run=run_id,
        kind=kind,
    )
    if row["run_id"] == run_id:
        return
    if row["run_id"] != row["parent_run_id"] or row["status"] not in (
        "failed",
        "cancelled",
    ):
        conflict("This job has already been replaced or completed.")
    reset = {"dropped": 0} if table == "suggestions" else {}
    await update(db, table, key, run_id=run_id, failure=None, **reset)
