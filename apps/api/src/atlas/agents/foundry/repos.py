"""An index is metadata. Revalidate the same root and membership before every read."""

import asyncio
import subprocess
import zlib
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import text

from atlas.core.auth import Once
from atlas.core.db import DB, Page, encode, engine, execute, one, rows
from atlas.core.jobs import enqueue
from atlas.core.models import ListPage

from . import repository as fs
from .models import BuildConnect, BuildFileView, BuildIndexEntry, BuildRepo, BuildScan
from .store import Row, current_run, insert, invalid, log, record

router = APIRouter()
ERRORS = (OSError, ValueError, subprocess.SubprocessError, zlib.error)
FAILED = "Repository scan failed. Check the folder, index and access permissions."
REPO = """select r.*,j.status scan_status,(select count(*) from build.file_index where repo_id=r.id) files
    from build.repos r left join core.runs j on j.id=r.scan_id"""


async def lookup(db, id):
    return await one(db, REPO + " where r.id=:i", i=id)


async def refresh(repo: Row, index: dict[str, Row]) -> None:
    repo["stale"] = None
    if repo.get("scan_status") in ("failed", "cancelled"):
        repo["last_error"] = FAILED
    if not repo["indexed_at"]:
        return
    try:
        changed, live = await asyncio.to_thread(fs.inspect, repo, list(index))
        repo["stale"] = changed or any(
            path not in live or live[path]["sha256"] != f["sha256"]
            for path, f in index.items()
        )
    except ERRORS:
        repo.update(stale=True, last_error=FAILED)


async def hydrate(db, items):
    if items:
        indexes: dict[UUID, dict[str, Row]] = {item["id"]: {} for item in items}
        for f in await rows(
            db,
            "select repo_id,path,sha256 from build.file_index where repo_id=any(cast(:ids as uuid[]))",
            ids=list(indexes),
        ):
            indexes[f["repo_id"]][f["path"]] = f
        for item in items:
            await refresh(item, indexes[item["id"]])
    return items


@router.get("/repos", response_model=ListPage[BuildRepo])
async def repos(product_id: UUID, page: Page, db: DB):
    result = await page.query(
        db, REPO + " where r.product_id=:p order by r.created_at,r.id", p=product_id
    )
    await hydrate(db, result["items"])
    return result


@router.get("/repos/{id}", response_model=BuildRepo)
async def get_repo(id: UUID, db: DB):
    return (await hydrate(db, [await lookup(db, id)]))[0]


@router.post("/repos", response_model=BuildRepo)
async def connect(body: BuildConnect, db: DB, once: Once):
    if once.cached:
        return once.cached
    await record(db, "products", body.product_id, True)
    try:
        device, inode = await asyncio.to_thread(fs.identify, body.path)
        path = str(fs.checked_path(body.path))
    except ERRORS:
        invalid(
            "Choose an accessible Git folder under your home directory without hidden folders or links.",
            "invalid_repo",
        )
    data = await insert(
        db,
        "repos",
        {"product_id": body.product_id, "device": device, "inode": inode, "path": path},
    )
    await log(db, "linked", "repository", data["id"])
    return await once.save(
        BuildRepo.model_validate(await get_repo(data["id"], db)).model_dump(mode="json")
    )


@router.delete("/repos/{id}", status_code=204)
async def remove(id: UUID, db: DB):
    await one(db, "delete from build.repos where id=:i returning id", i=id)
    await log(db, "unlinked", "repository", id)


@router.post("/repos/{id}/scan", response_model=BuildScan, status_code=202)
async def start_scan(id: UUID, db: DB, once: Once):
    if once.cached:
        return once.cached
    await record(db, "repos", id, True)
    run = await enqueue(
        db, "foundry", "build_scan", "Repository index", {"repo_id": id}, timeout=45
    )
    await execute(
        db,
        "update build.repos set scan_id=:r,last_error=null where id=:i",
        i=id,
        r=run["id"],
    )
    repo = await lookup(db, id)
    repo["stale"] = None
    return await once.save(
        BuildScan.model_validate({"repo": repo, "run": run}).model_dump(mode="json")
    )


async def perform(job):
    rid = UUID(job["payload"]["repo_id"])
    async with engine.connect() as db:
        repo = await record(db, "repos", rid)
    try:
        snapshot = await asyncio.to_thread(fs.scan, repo)
    except ERRORS:
        raise ValueError(FAILED) from None

    async def commit(db):
        current = await record(db, "repos", rid, True)
        if not await current_run(db, job["run_id"], current["scan_id"]):
            raise ValueError("Scan superseded")
        files = snapshot["entries"]

        await execute(db, "delete from build.file_index where repo_id=:i", i=rid)
        if files:
            await db.execute(
                text(
                    "insert into build.file_index(repo_id,path,size,language,sha256) values(:i,:path,:size,:language,:sha256)"
                ),
                [r | {"i": rid} for r in files],
            )
        await execute(
            db,
            """update build.repos set indexed_at=now(),scan_id=:run,head=:head,branch=:branch,dirty=:dirty,languages=:languages,
           skipped=:skipped,index_hash=:index_hash,last_error=null where id=:i""",
            i=rid,
            run=job["run_id"],
            **{
                k: encode(v) if k in ("languages", "skipped") else v
                for k, v in snapshot.items()
                if k != "entries"
            },
        )
        return {
            "summary": f"Indexed {len(files)} tracked files. Only metadata was saved."
        }

    return commit


@router.get("/repos/{id}/files", response_model=ListPage[BuildIndexEntry])
async def files(id: UUID, db: DB, page: Page, q: str = ""):
    await record(db, "repos", id)
    return await page.query(
        db,
        "select path,language,size,sha256 from build.file_index where repo_id=:i and strpos(lower(path),lower(:q))>0 order by path",
        i=id,
        q=q,
    )


@router.get("/repos/{id}/file", response_model=BuildFileView)
async def file(
    id: UUID,
    path: str,
    db: DB,
    start: int = Query(1, alias="from", ge=1),
    to: int | None = Query(None, ge=1),
):
    if not fs.safe_relative(path) or fs.private_name(path):
        raise HTTPException(403, "Path not allowed")
    if to is not None and to < start:
        invalid("Invalid line range")
    repo = await record(db, "repos", id)
    old = await one(
        db,
        "select sha256 from build.file_index where repo_id=:i and path=:p",
        i=id,
        p=path,
    )
    try:
        _, live = await asyncio.to_thread(fs.inspect, repo, [path], True)
    except ERRORS:
        raise HTTPException(409, "Repository unavailable") from None
    if path not in live:
        raise HTTPException(404, "File no longer available")
    f = live[path]
    lines = f.pop("text").splitlines()
    end = min(len(lines), to or start + 399, start + 399)
    if lines and start > len(lines):
        invalid("Line range outside file")
    return f | {
        "from": start,
        "to": end,
        "total_lines": len(lines),
        "changed_since_index": f["sha256"] != old["sha256"],
        "lines": [{"number": i, "text": lines[i - 1]} for i in range(start, end + 1)],
    }


async def file_states(db, items: list[Row]) -> str | None:
    """Batch DB reads by product. Ambiguous matches never count as indexed."""
    wanted: dict[UUID, set[str]] = {}
    for t in items:
        if t["files"]:
            wanted.setdefault(t["product_id"], set()).update(t["files"])
    if not wanted:
        return None
    linked = await rows(
        db,
        "select * from build.repos where product_id=any(cast(:ids as uuid[])) and indexed_at is not null",
        ids=list(wanted),
    )
    indexed: dict[UUID, dict[str, str]] = {r["id"]: {} for r in linked}
    for f in await rows(
        db,
        "select repo_id,path,sha256 from build.file_index where repo_id=any(cast(:ids as uuid[])) and path=any(cast(:paths as text[]))",
        ids=list(indexed),
        paths=list(set.union(*wanted.values())),
    ):
        indexed[f["repo_id"]][f["path"]] = f["sha256"]
    states: dict[tuple[UUID, str], list[Row]] = {}
    commits = set()
    for repo in linked:
        pid = repo["product_id"]
        subset = {p: h for p, h in indexed[repo["id"]].items() if p in wanted[pid]}
        if not subset:
            continue
        try:
            changed, live = await asyncio.to_thread(fs.inspect, repo, list(subset))
            commits.add(repo["head"])
            for path, old in subset.items():
                state = (
                    "missing"
                    if path not in live
                    else "changed"
                    if changed or live[path]["sha256"] != old
                    else "indexed"
                )
                states.setdefault((pid, path), []).append(
                    {
                        "path": path,
                        "state": state,
                        "sha256": old if state == "indexed" else None,
                    }
                )
        except ERRORS:
            for path in subset:
                states.setdefault((pid, path), []).append(
                    {"path": path, "state": "not_checked", "sha256": None}
                )
    available = {r["product_id"] for r in linked}
    for t in items:
        checked = []
        for path in t["files"]:
            matches = states.get((t["product_id"], path), [])
            checked.append(
                matches[0]
                if len(matches) == 1
                else {
                    "path": path,
                    "sha256": None,
                    "state": "not_checked"
                    if matches or t["product_id"] not in available
                    else "missing",
                }
            )
        t["files"] = checked
    return commits.pop() if len(commits) == 1 else None
