"""Drafts: text, versions, hooks, claims, flags, approval and export."""

from typing import Any, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Response

from atlas.core.auth import Once
from atlas.core.db import DB, Page, conflict, execute, first, one
from atlas.core.models import ListPage

from .claims import sentences
from .models import (
    BlocksInput,
    ClaimInput,
    ContentClaimPatch,
    ContentDraft,
    ContentDraftInput,
    ContentDraftPatch,
    ContentDraftSummary,
    DraftStatus,
    FlagPatch,
    ReadyInput,
    RestoreInput,
    VersionText,
)
from .store import (
    FAILED,
    NAMES,
    TITLE,
    blockers,
    editable,
    exclusive,
    get_draft,
    insert,
    lock,
    note,
    recheck,
    save_blocks,
    source_text,
    unready,
    update,
)
from .writing import Part, export, fingerprint, put_hook

router = APIRouter()
SUMMARY = f"""select * from (select d.id,d.version,{TITLE},d.idea_id,d.format,{FAILED},d.ready_sha256,
    (select count(*)::int from content.draft_blocks b where b.draft_id=d.id) blocks,
    (select count(*)::int from content.claims c where c.draft_id=d.id and c.status in ('open','stale')) open_claims,
    (select count(*)::int from content.flags f where f.draft_id=d.id and f.blocking) blocking_flags,
    d.is_mock,d.updated_at,d.is_demo from content.drafts d left join content.ideas i on i.id=d.idea_id) s"""


@router.get("/drafts", response_model=ListPage[ContentDraftSummary])
async def drafts(db: DB, page: Page, status: DraftStatus | None = None):
    return await page.query(
        db,
        SUMMARY
        + " where status=coalesce(cast(:s as text),status) order by updated_at desc,id",
        s=status,
    )


@router.get("/drafts/{id}", response_model=ContentDraft)
async def draft(id: UUID, db: DB):
    return await get_draft(db, id)


async def start(db, format: str, idea_id: UUID | None, **more) -> UUID:
    """An empty draft. An idea that gets one is being worked on."""
    if idea_id:
        found = await lock(db, "ideas", idea_id)
        if found["status"] == "dropped":
            conflict("This idea is dropped. Take it up again first")
        if found["status"] == "inbox":
            await update(db, "ideas", idea_id, {"status": "drafting"})
    return await insert(
        db,
        "drafts",
        {
            "format": format,
            "idea_id": idea_id,
            "privacy": None if idea_id else "unsure",
            "content_sha256": fingerprint(format, []),
        }
        | more,
    )


@router.post("/drafts", response_model=ContentDraft)
async def add_draft(body: ContentDraftInput, db: DB, once: Once):
    if once.cached:
        return once.cached
    await exclusive(db)
    id = await start(db, body.format, body.idea_id, status="editing")
    await save_blocks(db, id, [b.model_dump() for b in body.blocks], "Started by hand")
    await recheck(db, id)
    await note(
        db, "created", "content_draft", id, f"{NAMES[body.format]} draft started"
    )
    return await once.save(await get_draft(db, id))


@router.put("/drafts/{id}/blocks", response_model=ContentDraft)
async def save(id: UUID, body: BlocksInput, db: DB):
    """Saves, splits, joins and orders. Ends an approval when anything differs."""
    d = await editable(db, id, body.version)
    if await save_blocks(db, id, [b.model_dump() for b in body.blocks], "Edited"):
        await note(
            db, "updated", "content_draft", id, f"{NAMES[d['format']]} draft edited"
        )
    return await get_draft(db, id)


@router.patch("/drafts/{id}", response_model=ContentDraft)
async def edit(id: UUID, body: ContentDraftPatch, db: DB):
    d = await editable(db, id, body.version)
    if body.privacy is not None:
        if d["idea_id"]:
            conflict("The idea decides whether this may be published")
        await update(db, "drafts", id, {"privacy": body.privacy})
        await recheck(db, id)
    if body.chosen_hook_id is not None:
        texts = {h["id"]: h["text"] for h in d["hooks"]}
        hook = texts.get(str(body.chosen_hook_id))
        if hook is None:
            raise HTTPException(422, "This opening does not belong to the draft")
        blocks = (await get_draft(db, id))["blocks"]
        top: dict[str, Any] = (
            blocks[0] if blocks else {"id": None, "text": "", "alt_text": None}
        )
        earlier = texts.get(str(d["chosen_hook_id"]))
        top = top | {"text": put_hook(top["text"], hook, earlier)}
        await update(db, "drafts", id, {"chosen_hook_id": body.chosen_hook_id})
        await save_blocks(db, id, [top, *blocks[1:]], "Opening chosen")
    return await get_draft(db, id)


@router.delete("/drafts/{id}", status_code=204)
async def delete_draft(id: UUID, db: DB):
    """The idea and its sources stay."""
    await exclusive(db)
    d = await lock(db, "drafts", id)
    if d["status"] == "published":
        conflict("A published draft is the record of what was approved")
    await execute(db, "delete from content.drafts where id=:i", i=id)
    await execute(
        db,
        """update content.ideas i set status='inbox',version=version+1 where id=:i and status='drafting'
    and not exists(select 1 from content.drafts d where d.idea_id=i.id)""",
        i=d["idea_id"],
    )
    await note(
        db, "deleted", "content_draft", id, f"{NAMES[d['format']]} draft deleted"
    )


async def _version(db, id, number) -> dict[str, Any]:
    return await one(
        db,
        "select number,blocks from content.draft_versions where draft_id=:i and number=:n",
        i=id,
        n=number,
    )


@router.get("/drafts/{id}/versions/{number}", response_model=VersionText)
async def version(id: UUID, number: int, db: DB):
    return await _version(db, id, number)


@router.post("/drafts/{id}/restore", response_model=ContentDraft)
async def restore(id: UUID, body: RestoreInput, db: DB):
    """A new version with the old text. Earlier confirmations do not come back."""
    await editable(db, id, body.version)
    wanted = (await _version(db, id, body.number))["blocks"]
    free = (await get_draft(db, id))["blocks"]
    blocks: list[dict[str, Any]] = [{"id": None} | b for b in wanted]
    for exact in (True, False):
        for b in blocks:
            if b["id"] is None:
                same = next(
                    (f for f in free if not exact or f["text"] == b["text"]), None
                )
                if same:
                    b["id"] = same["id"]
                    free.remove(same)
    if await save_blocks(db, id, blocks, f"Version {body.number} restored"):
        await note(
            db, "updated", "content_draft", id, f"Version {body.number} restored"
        )
    return await get_draft(db, id)


# Claims and flags


def _need(code: str, message: str, **details) -> None:
    error: dict[str, Any] = {"code": code, "message": message}
    raise HTTPException(422, error | ({"details": details} if details else {}))


@router.post("/drafts/{id}/claims", response_model=ContentDraft)
async def add_claim(id: UUID, body: ClaimInput, db: DB):
    """Lists a sentence that the code did not recognise as a statement."""
    await editable(db, id)
    d = await get_draft(db, id)
    block = next((b for b in d["blocks"] if b["id"] == body.block_id), None)
    if not block:
        raise HTTPException(404, "Record not found")
    found = [
        s for s in sentences(block["text"]) if s.start <= body.start < body.end <= s.end
    ]
    if not found:
        raise HTTPException(422, "Choose one sentence")
    place = {"block_id": body.block_id, "start": found[0].start, "end": found[0].end}
    if place not in d["unlisted"]:
        return d  # it is listed already
    await insert(
        db,
        "claims",
        {
            "draft_id": id,
            "block_id": body.block_id,
            "position": len(d["claims"]) + 1,
            "text": found[0].text,
            "by_owner": True,
        },
    )
    await recheck(db, id)
    await unready(db, id)
    await execute(db, "update content.drafts set version=version+1 where id=:i", i=id)
    await note(db, "created", "claim", id, "Owner listed a statement to confirm")
    return await get_draft(db, id)


@router.patch("/claims/{id}", response_model=ContentDraft)
async def edit_claim(id: UUID, body: ContentClaimPatch, db: DB):
    """Only the owner confirms. Any change to a claim ends an approval."""
    found = await one(db, "select draft_id from content.claims where id=:i", i=id)
    await editable(db, found["draft_id"])
    c = await one(db, "select * from content.claims where id=:i", i=id)
    if body.text is not None and body.text != c["text"]:
        conflict("This sentence changed meanwhile. Read it again", "text_changed")
    if c["status"] == "reworded":
        conflict("This sentence no longer states anything to confirm")
    if body.status in ("reworded", "stale"):
        _need("validation_error", "ATLAS sets this state when the sentence changes")
    data: dict[str, Any] = {"kind": body.kind or c["kind"]}
    if "source" in body.model_fields_set:
        s = body.source
        data |= {
            "source_artifact_id": s and s.artifact_id,
            "source_url": s and s.url,
            "source_note": (s and s.note) or None,
        }
        if s and s.artifact_id:
            await source_text(db, s.artifact_id)
    changed = any(data[k] != c[k] for k in data)
    status = body.status or ("open" if changed else c["status"])
    # Write it unconfirmed first, so that the numbers are compared with this source.
    data |= {"status": "stale" if c["status"] == "stale" else "open"}
    data["mismatch_confirmed"] = False
    await _write_claim(db, id, data)
    await recheck(db, found["draft_id"])
    if status == "confirmed":
        fresh = await one(db, "select * from content.claims where id=:i", i=id)
        sourced = any(
            fresh[k] for k in ("source_artifact_id", "source_url", "source_note")
        )
        if fresh["kind"] == "unsorted":
            _need("kind_needed", "Say what kind of statement this is")
        if fresh["kind"] == "measured" and not sourced:
            _need("source_needed", "A measured statement needs its source")
        kept = not changed and c["mismatch_confirmed"]
        if fresh["mismatch"] and not (body.confirm_mismatch or kept):
            _need(
                "number_not_in_source",
                "The source does not contain every number of this sentence",
                numbers=fresh["mismatch"],
            )
        await _write_claim(
            db,
            id,
            {"status": "confirmed", "mismatch_confirmed": bool(fresh["mismatch"])},
        )
        await note(db, "confirmed", "claim", id, "Owner confirmed a statement")
    elif body.status == "open":
        await _write_claim(db, id, {"status": "open"})
    if changed or status != c["status"]:
        await unready(db, found["draft_id"])
    await execute(
        db,
        "update content.drafts set version=version+1 where id=:i",
        i=found["draft_id"],
    )
    return await get_draft(db, found["draft_id"])


async def _write_claim(db, id, data: dict[str, Any]) -> None:
    await execute(
        db,
        f"update content.claims set {','.join(f'{k}=:{k}' for k in data)} where id=:id",
        id=id,
        **data,
    )


@router.patch("/flags/{id}", response_model=ContentDraft)
async def resolve_flag(id: UUID, body: FlagPatch, db: DB):
    found = await one(db, "select draft_id from content.flags where id=:i", i=id)
    await editable(db, found["draft_id"])
    f = await one(db, "select blocking from content.flags where id=:i", i=id)
    if f["blocking"]:
        conflict("This must be solved in the draft or its idea. It cannot be accepted")
    await execute(
        db, "update content.flags set resolved=:r where id=:i", i=id, r=body.resolved
    )
    await execute(
        db,
        "update content.drafts set version=version+1 where id=:i",
        i=found["draft_id"],
    )
    return await get_draft(db, found["draft_id"])


# Approval and export


def _refuse(message: str, reasons: list[dict[str, Any]]) -> None:
    details = {
        "reasons": [r | {"id": str(r["id"]) if r["id"] else None} for r in reasons]
    }
    raise HTTPException(
        409, {"code": "not_ready", "message": message, "details": details}
    )


def _sha(d: dict[str, Any]) -> str:
    return fingerprint(
        d["format"], [Part(b["text"], b["alt_text"]) for b in d["blocks"]]
    )


@router.post("/drafts/{id}/ready", response_model=ContentDraft)
async def ready(id: UUID, body: ReadyInput, db: DB):
    """Binds the owner's approval to exactly the stored content."""
    await editable(db, id, body.version)
    await recheck(db, id)
    d = await get_draft(db, id)
    if d["blockers"]:
        _refuse("This draft cannot be approved yet", d["blockers"])
    if d["status"] == "ready":
        return d
    await update(
        db,
        "drafts",
        id,
        {"status": "ready", "content_sha256": _sha(d), "ready_sha256": _sha(d)},
    )
    await note(
        db, "approved", "content_draft", id, f"{NAMES[d['format']]} draft is ready"
    )
    return await get_draft(db, id)


@router.get(
    "/drafts/{id}/export",
    response_class=Response,
    responses={200: {"content": {"text/plain": {}, "text/markdown": {}}}},
)
async def export_draft(id: UUID, db: DB, format: Literal["text", "md"] = "text"):
    """The approved text, only if it is still exactly what was approved."""
    await exclusive(db)
    d = await get_draft(db, id)
    if d["status"] == "ready":
        await recheck(db, id)
        d = await get_draft(db, id)
    if d["status"] not in ("ready", "published"):
        _refuse("Approve this draft first", blockers(d))
    if _sha(d) != d["ready_sha256"]:
        _refuse("The stored text is not the approved text", [])
    parts = [Part(b["text"], b["alt_text"]) for b in d["blocks"]]
    return Response(
        export(d["format"], parts, format == "md"),
        media_type="text/markdown" if format == "md" else "text/plain",
        headers={"X-Approved-SHA256": d["ready_sha256"]},
    )


async def has_open(db) -> dict[str, int]:
    """Counts for Home, without any title."""
    return await first(
        db,
        """select count(*) filter(where status='ready')::int ready,count(*) filter(where status='editing')::int editing
    from content.drafts""",
    )
