import csv
import io
import json
from collections import Counter, defaultdict
from datetime import datetime
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, StrictInt, ValidationError
from sqlalchemy import text

from atlas.core.auth import digest
from atlas.core.db import DB, Page, encode, execute, one, rows
from atlas.core.models import Input, ListPage

router = APIRouter()
Split = Literal["dev", "calibration", "holdout"]


class Case(Input):
    id: str = Field(min_length=1, max_length=512)
    expected: StrictInt | None = Field(ge=0, le=1)
    a: StrictInt | None = Field(ge=0, le=1)
    b: StrictInt | None = Field(ge=0, le=1)
    input: str | None = None
    expected_text: str | None = None
    a_output: str | None = None
    b_output: str | None = None
    a_latency_ms: float | None = Field(None, ge=0, strict=True)
    b_latency_ms: float | None = Field(None, ge=0, strict=True)
    a_status: Literal["ok", "timeout", "error"] | None = None
    b_status: Literal["ok", "timeout", "error"] | None = None
    group: str | None = None
    split: Split | None = None
    tags: list[str] | None = None
    tools_a: list[dict | str] | None = None
    tools_b: list[dict | str] | None = None


class Upload(Input):
    format: Literal["jsonl", "csv"]
    content: str = Field(max_length=50_000_000)


class Create(Upload):
    name: str = Field(min_length=1)
    origin: Literal["synthetic", "observed"]
    notes: str = ""


class Revision(Upload):
    reason: str = Field(min_length=1)


class Version(BaseModel):
    id: UUID
    number: int
    sha256: str
    row_count: int
    splits: dict[str, int]
    duplicate_inputs: int
    split_leaks: int
    reason: str | None
    created_at: datetime
    holdout_exposed_at: datetime | None


class Dataset(BaseModel):
    id: UUID
    name: str
    origin: str
    is_demo: bool
    versions: list[Version]


class Validation(BaseModel):
    valid: bool
    row_count: int
    errors: list[dict]
    duplicate_ids: list[str]
    columns: list[str]
    preview: list[dict]


def unique(pairs):
    if len(dict(pairs)) != len(pairs):
        raise ValueError("duplicate_key")
    return dict(pairs)


def csv_row(keys, vals):
    if len(keys) != len(vals):
        raise ValueError("wrong_columns")
    row: dict = {}
    for k, v in zip(keys, vals):
        if not v:
            row[k] = None
        elif k in ("a", "b", "expected"):
            if v not in ("1", "0"):
                raise ValueError("invalid_label")
            row[k] = int(v)
        elif k.endswith("_latency_ms"):
            row[k] = float(v)
        elif k == "tags":
            row[k] = v.split("|")
        else:
            row[k] = v
    return row


def parse(body):
    errors = []
    result = []
    seen = set()
    dupes = set()
    columns = set()

    def error(line, code, field=None):
        errors.append(
            {
                "line": line,
                "field": field,
                "code": code,
                "message": code.replace("_", " "),
            }
        )

    def read():
        if body.format == "jsonl":
            for n, line in enumerate(body.content.split("\n"), 1):
                if line.strip():
                    try:
                        yield n, json.loads(line, object_pairs_hook=unique)
                    except (ValueError, RecursionError):
                        error(n, "invalid_json")
        else:
            reader = csv.reader(io.StringIO(body.content), strict=True)
            try:
                keys = next(reader, [])
                columns.update(keys)
                if (
                    len(set(keys)) != len(keys)
                    or set(keys) - set(Case.model_fields)
                    or set(keys) & {"tools_a", "tools_b"}
                ):
                    error(1, "invalid_header")
                for values in reader:
                    if not values:
                        continue
                    try:
                        yield reader.line_num, csv_row(keys, values)
                    except ValueError:
                        error(reader.line_num, "invalid_csv_value")
            except csv.Error:
                error(reader.line_num, "invalid_csv")

    for line, raw in read():
        if isinstance(raw, dict):
            columns.update(raw)
        try:
            row = Case.model_validate(raw).model_dump()
            if "\\u0000" in encode(row):
                raise ValueError
            encode(row).encode()
        except ValidationError as exc:
            for e in exc.errors():
                error(line, e["type"], str(e["loc"][0]) if e["loc"] else None)
            continue
        except (ValueError, RecursionError):
            error(line, "invalid_value")
            continue
        for k in ("a", "b"):
            if row[k] is not None and row[k + "_status"] in ("error", "timeout"):
                error(line, "answer_with_failed_status", k)
        if row["id"] in seen:
            dupes.add(row["id"])
            error(line, "duplicate_id", "id")
        seen.add(row["id"])
        result.append(row)
    if not errors and not result:
        error(1, "empty_dataset")
    return {
        "valid": not errors,
        "row_count": len(result),
        "errors": errors,
        "duplicate_ids": sorted(dupes),
        "columns": sorted(columns),
        "preview": [r for r in result[:5] if r["split"] != "holdout"],
    }, result


@router.post("/datasets/validate", response_model=Validation)
async def validate(body: Upload):
    return parse(body)[0]


async def add(db, id, body, reason):
    report, items = parse(body)
    if not report["valid"]:
        raise HTTPException(422, {"message": "Dataset rejected", "details": report})
    await one(db, "select id from eval.datasets where id=:i for update", i=id)
    counts = Counter(r["split"] or "unassigned" for r in items)
    splits = {k: counts[k] for k in ("dev", "calibration", "holdout", "unassigned")}
    groups = defaultdict(set)
    inputs = []
    for r in items:
        if r["input"]:
            inputs.append(r["input"])
        for k in ("input", "group"):
            if r[k] and r["split"]:
                groups[k, r[k]].add(r["split"])
    version = await one(
        db,
        """insert into eval.dataset_versions(dataset_id,number,sha256,row_count,splits,duplicate_inputs,split_leaks,reason)
      select :i,coalesce(max(number),0)+1,:h,:n,:splits,:dupes,:leaks,:r from eval.dataset_versions where dataset_id=:i returning id""",
        i=id,
        h=digest(encode(items)),
        n=len(items),
        splits=encode(splits),
        dupes=len(inputs) - len(set(inputs)),
        leaks=sum(len(x) > 1 for x in groups.values()),
        r=reason,
    )
    await db.execute(
        text(
            "insert into eval.cases(version_id,position,case_id,split,body) values(:v,:p,:id,:s,:b)"
        ),
        [
            {"v": version["id"], "p": p, "id": r["id"], "s": r["split"], "b": encode(r)}
            for p, r in enumerate(items)
        ],
    )
    return await dataset(id, db)


@router.post("/datasets", response_model=Dataset)
async def create_dataset(body: Create, db: DB):
    d = await one(
        db,
        "insert into eval.datasets(name,origin,notes,is_demo) values(:n,:o,:notes,false) returning id",
        n=body.name,
        o=body.origin,
        notes=body.notes,
    )
    return await add(db, d["id"], body, None)


@router.post("/datasets/{id}/versions", response_model=Dataset)
async def revise_dataset(id: UUID, body: Revision, db: DB):
    return await add(db, id, body, body.reason)


@router.get("/datasets/{id}", response_model=Dataset)
async def dataset(id: UUID, db: DB):
    d = await one(
        db, "select id,name,origin,is_demo from eval.datasets where id=:i", i=id
    )
    d["versions"] = await rows(
        db,
        "select * from eval.dataset_versions where dataset_id=:i order by number",
        i=id,
    )
    return d


@router.get("/datasets", response_model=ListPage[Dataset])
async def datasets(db: DB, page: Page):
    result = await page.query(
        db, "select id from eval.datasets order by created_at desc"
    )
    result["items"] = [await dataset(d["id"], db) for d in result["items"]]
    return result


async def expose(db, id):
    await execute(
        db,
        "update eval.dataset_versions set holdout_exposed_at=coalesce(holdout_exposed_at,now()) where id=:i and (splits->>'holdout')::int>0",
        i=id,
    )


@router.get("/dataset-versions/{id}/cases", response_model=ListPage[Case])
async def cases(
    id: UUID,
    page: Page,
    db: DB,
    split: str = "",
    q: str = "",
    reveal_holdout: bool = False,
):
    await one(db, "select id from eval.dataset_versions where id=:i", i=id)
    if reveal_holdout:
        await expose(db, id)
    result = await page.query(
        db,
        """select body from eval.cases where version_id=:i and (:reveal or split is distinct from 'holdout')
    and (:s='' or coalesce(split,'unassigned')=:s) and strpos(lower(body::text),lower(:q))>0 order by position""",
        i=id,
        reveal=reveal_holdout,
        s=split,
        q=q,
    )
    result["items"] = [r["body"] for r in result["items"]]
    return result
