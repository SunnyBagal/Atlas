"""Local files, immutable text and private reading notes."""

import asyncio
import logging
import os
import stat
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException, Request, Response
from sqlalchemy import text
from starlette.datastructures import UploadFile
from starlette.formparsers import MultiPartException, MultiPartParser

from atlas.core import assist
from atlas.core.auth import Once
from atlas.core.db import DATA, DB, Page, engine, first, one, rows
from atlas.core.jobs import enqueue, get_run
from atlas.core.models import ListPage

from . import extract, library, rules
from . import models as m
from . import store as s

router = APIRouter()
MAX_FILE = extract.MOST_BYTES


def path_for(digest):
    return DATA / "research" / digest


def save_pdf(data, digest):
    path = path_for(digest)
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    if path.parent.is_symlink():
        raise HTTPException(409, "The PDF folder has changed.")
    if path.exists():
        read_pdf(digest)
        return
    with TemporaryDirectory(dir=path.parent) as folder:
        pending = Path(folder) / "upload"
        pending.write_bytes(data)
        pending.replace(path)


def read_pdf(digest):
    try:
        path = path_for(digest)
        if path.parent.is_symlink():
            raise HTTPException(409, "The PDF folder has changed.")
        fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
        with open(fd, "rb") as file:
            if not stat.S_ISREG(os.fstat(fd).st_mode):
                raise HTTPException(409, "The stored PDF is unavailable.")
            data = file.read(MAX_FILE + 1)
        if sha256(data).hexdigest() == digest:
            return data
    except OSError:
        pass
    raise HTTPException(409, "The stored PDF is missing or changed.")


async def discard_unused(digests: list[str]):
    # Runs after the request transaction commits. Serialize against any new upload.
    async with engine.begin() as db:
        await s.catalog(db)
        used = await rows(
            db,
            "select sha256 from research.versions where sha256=any(cast(:hashes as text[]))",
            hashes=digests,
        )
        for digest in set(digests) - {row["sha256"] for row in used}:
            path = path_for(digest)
            try:
                if not path.parent.is_symlink():
                    path.unlink(missing_ok=True)
            except OSError:
                logging.getLogger(__name__).warning(
                    "An unused PRISM PDF could not be removed."
                )


async def bounded(request: Request):
    # Apply a limit before the multipart parser spools an entire chunked upload.
    remaining = MAX_FILE + 65536
    async for chunk in request.stream():
        remaining -= len(chunk)
        if remaining < 0:
            raise HTTPException(413, "Choose a PDF of at most 30 MB.")
        yield chunk


@router.post(
    "/papers/{id}/pdf",
    operation_id="prism_upload_pdf",
    response_model=m.PrismUpload,
    status_code=202,
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "multipart/form-data": {
                    "schema": {
                        "type": "object",
                        "required": ["file"],
                        "properties": {"file": {"type": "string", "format": "binary"}},
                    }
                }
            },
        }
    },
)
async def upload(id: UUID, request: Request, db: DB):
    if (
        request.headers.get("content-type", "").partition(";")[0].lower()
        != "multipart/form-data"
    ):
        s.invalid("Upload a PDF as multipart form data.")
    parser = MultiPartParser(
        request.headers, bounded(request), max_files=1, max_fields=0
    )
    try:
        form = await parser.parse()
    except MultiPartException:
        s.invalid("Upload one PDF at a time.")
    try:
        file = form.get("file")
        if not isinstance(file, UploadFile):
            s.invalid("Choose a PDF file.")
        data = await file.read(MAX_FILE + 1)
    finally:
        await form.close()
    if len(data) > MAX_FILE:
        raise HTTPException(413, "Choose a PDF of at most 30 MB.")
    if not data:
        s.invalid("Choose a non-empty PDF.")
    digest = sha256(data).hexdigest()
    await s.catalog(db)
    p = await s.visible(db, id, True)
    old = await first(
        db,
        f"""select v.id,v.run_id from research.versions v {s.PARENT} where p.id=:id and v.sha256=:h
        order by (v.paper_id=:id) desc,v.created_at desc limit 1 for update of v""",
        id=id,
        h=digest,
    )
    await asyncio.to_thread(save_pdf, data, digest)
    if old:
        run = await get_run(old["run_id"], db)
        if run["status"] in ("failed", "cancelled"):
            run = await enqueue(
                db,
                "prism",
                "paper_extract",
                "Extract PDF text",
                {"version_id": old["id"]},
                timeout=90,
                parent=old["run_id"],
            )
            await s.update(db, "versions", old["id"], run_id=run["id"], failure=None)
    else:
        vid = uuid4()
        run = await enqueue(
            db,
            "prism",
            "paper_extract",
            "Extract PDF text",
            {"version_id": vid},
            timeout=90,
        )
        await s.insert(
            db,
            "versions",
            id=vid,
            paper_id=id,
            sha256=digest,
            label=f"PDF {digest[:8]}",
            published_on=p["published_on"],
            run_id=run["id"],
        )
        await s.update(db, "papers", id, version=p["version"] + 1)
    return {"paper": await library.paper(id, db), "run": run}


async def perform(job):
    vid = job["payload"]["version_id"]
    async with engine.begin() as db:
        await assist.guard(db, job)
        await s.bind_run(db, job["kind"], job["payload"], job["run_id"])
        v = await one(
            db,
            "select sha256 from research.versions where id=:v and run_id=:r",
            v=vid,
            r=job["run_id"],
        )
    try:
        # Bind extraction to the same bytes we hashed, even if storage changes.
        with TemporaryDirectory(prefix="prism-version-") as folder:
            snapshot = Path(folder) / "source.pdf"
            data = await asyncio.to_thread(read_pdf, v["sha256"])
            await asyncio.to_thread(snapshot.write_bytes, data)
            del data
            result = await extract.extract(snapshot)
    except (extract.Unreadable, HTTPException) as exc:
        reason = (
            exc.reason
            if isinstance(exc, extract.Unreadable)
            else "The PDF is missing or changed."
        )
        async with engine.begin() as db:
            await assist.guard(db, job)
            await s.update(db, "versions", vid, failure=reason)
        raise assist.Failure(reason) from None
    values = [
        {
            "v": vid,
            "page": p.page,
            "section": p.section,
            "pos": p.position,
            "body": p.text,
            "sha": rules.digest(p.text),
        }
        for p in result.passages
    ]

    async def commit(db):
        await s.update(
            db, "versions", vid, pages=result.pages, empty_pages=result.empty_pages
        )
        await db.execute(
            text("""insert into research.passages(version_id,page,section,position,text,sha256)
         values(:v,:page,:section,:pos,:body,:sha)"""),
            values,
        )
        return {
            "summary": f"Extracted {len(values)} passages.",
            "uncertainties": result.warnings,
        }

    return commit


@router.get("/papers/{id}/file", response_class=Response)
async def download(id: UUID, db: DB, version_id: UUID | None = None):
    file = await one(
        db,
        f"""select v.sha256 from research.versions v {s.PARENT}
     where p.id=:id and v.sha256 is not null and (cast(:vid as uuid) is null or v.id=:vid)
     order by v.created_at desc limit 1""",
        id=id,
        vid=version_id,
    )
    data = await asyncio.to_thread(read_pdf, file["sha256"])
    return Response(
        data,
        media_type="application/pdf",
        headers={
            "Content-Disposition": 'attachment; filename="paper.pdf"',
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "no-store",
        },
    )


@router.post("/papers/{id}/passages", response_model=m.PrismPassage)
async def paste(id: UUID, body: m.PrismPaste, db: DB, once: Once):
    if once.cached:
        return once.cached
    if not body.text.strip():
        s.invalid("Enter passage text.")
    p = await s.visible(db, id, True)
    v = await one(
        db,
        "select * from research.versions where paper_id=:id order by created_at desc limit 1",
        id=id,
    )
    if v["label"] != "Manual text":
        v = await s.insert(
            db,
            "versions",
            paper_id=id,
            label="Manual text",
            published_on=p["published_on"],
        )
    pos = await one(
        db,
        "select coalesce(max(position),0)+1 n from research.passages where version_id=:v",
        v=v["id"],
    )
    row = await s.insert(
        db,
        "passages",
        version_id=v["id"],
        position=pos["n"],
        sha256=rules.digest(body.text),
        **body.model_dump(),
    )
    await s.update(db, "papers", id, version=p["version"] + 1)
    await s.log(db, "passage", row["id"], "created")
    return await once.save(row)


@router.get("/papers/{id}/passages", response_model=ListPage[m.PrismPassage])
async def passages(
    id: UUID,
    db: DB,
    paging: Page,
    q: str = "",
    page: int | None = None,
    version_id: UUID | None = None,
):
    v = await s.edition(db, id, version_id)
    return await paging.query(
        db,
        """select * from research.passages where version_id=:v and (cast(:page as int) is null or page=:page)
        and strpos(lower(text),lower(:q))>0 order by position""",
        v=v["id"],
        page=page,
        q=q,
    )


MARKS = f"""select e.*,{s.QUOTE} from research.annotations e {s.ANCHOR}"""


@router.get("/annotations", response_model=ListPage[m.PrismAnnotation])
async def marks(db: DB, page: Page, paper_id: UUID | None = None, q: str = ""):
    return await page.query(
        db,
        "select * from ("
        + MARKS
        + """) a where (cast(:pid as uuid) is null or paper_id=:pid)
    and strpos(lower(concat_ws(' ',quote,note,paper_title)),lower(:q))>0 order by created_at desc,id""",
        pid=paper_id,
        q=q,
    )


@router.post("/annotations", response_model=m.PrismAnnotation)
async def highlight(body: m.PrismHighlight, db: DB, once: Once):
    if once.cached:
        return once.cached
    await s.spans(db, [body])
    row = await s.insert(
        db,
        "annotations",
        passage_id=body.passage_id,
        start_pos=body.start,
        end_pos=body.end,
        note=body.note,
        colour=body.colour,
    )
    await s.log(db, "annotation", row["id"], "created")
    return await once.save(await one(db, MARKS + " where e.id=:id", id=row["id"]))


@router.patch("/annotations/{id}", response_model=m.PrismAnnotation)
async def change(id: UUID, body: m.PrismMarkEdit, db: DB):
    await s.lock(db, "annotations", id, body.version)
    await s.update(
        db,
        "annotations",
        id,
        version=body.version + 1,
        **body.model_dump(exclude={"version"}, exclude_none=True),
    )
    await s.log(db, "annotation", id)
    return await one(db, MARKS + " where e.id=:id", id=id)


@router.delete("/annotations/{id}", status_code=204)
async def erase(id: UUID, db: DB):
    await s.remove(db, "annotations", id, "annotation")


NOTES = """select n.*,array(select distinct coalesce(p.merged_into,p.id) from research.note_papers i join research.papers p on p.id=i.paper_id where i.note_id=n.id) paper_ids from research.notes n"""


@router.get("/notes", response_model=ListPage[m.PrismNote])
async def notes(db: DB, page: Page, paper_id: UUID | None = None, q: str = ""):
    return await page.query(
        db,
        "select * from ("
        + NOTES
        + """) x where (cast(:pid as uuid) is null or :pid=any(paper_ids))
    and strpos(lower(concat_ws(' ',title,text)),lower(:q))>0 order by updated_at desc,id""",
        pid=paper_id,
        q=q,
    )


@router.post("/notes", response_model=m.PrismNote)
async def add_note(body: m.PrismNoteInput, db: DB, once: Once):
    if once.cached:
        return once.cached
    row = await s.insert(db, "notes", title=body.title, text=body.text)
    await s.link(db, "note", row["id"], body.paper_ids)
    await s.log(db, "note", row["id"], "created")
    return await once.save(await one(db, NOTES + " where n.id=:id", id=row["id"]))


@router.patch("/notes/{id}", response_model=m.PrismNote)
async def edit_note(id: UUID, body: m.PrismNoteEdit, db: DB):
    await s.lock(db, "notes", id, body.version)
    await s.update(
        db,
        "notes",
        id,
        version=body.version + 1,
        **body.model_dump(exclude={"version", "paper_ids"}, exclude_none=True),
    )
    if body.paper_ids is not None:
        await s.link(db, "note", id, body.paper_ids)
    await s.log(db, "note", id)
    return await one(db, NOTES + " where n.id=:id", id=id)


@router.delete("/notes/{id}", status_code=204)
async def delete_note(id: UUID, db: DB):
    await s.remove(db, "notes", id, "note")
