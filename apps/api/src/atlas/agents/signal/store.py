"""Shared reads and writes of the content schema."""

from datetime import date
from typing import Any
from uuid import UUID, uuid4

from fastapi import HTTPException
from pydantic import ValidationError

from atlas.core.db import check, encode, execute, first, one, rows
from atlas.core.jobs import audit
from atlas.core.records import read_artifact

from . import claims, flags
from .counting import count
from .models import VoiceInput, merge
from .writing import LIMITED, Part, fingerprint, source_note

VOICE = ",".join(VoiceInput.model_fields)
JSON = {"hooks", "blocks"}
MOST_SOURCE = 500_000


async def today(db) -> date:
    """The owner's calendar day, not the server's."""
    return (
        await one(
            db,
            "select (now() at time zone (settings->>'time_zone'))::date d from core.preferences",
        )
    )["d"]


async def exclusive(db) -> None:
    """One content write at a time.

    Approval depends on the draft, its idea and the voice together, so a change
    of one may never overtake a check of the others. Taken before any row lock.
    """
    await execute(db, "select pg_advisory_xact_lock(hashtext('content.approval'))")


async def insert(db, table: str, data: dict[str, Any], more: str = "") -> Any:
    data = {k: encode(v) if k in JSON else v for k, v in data.items()}
    result = await execute(
        db,
        f"insert into content.{table}({','.join(data)}) values({','.join(':' + k for k in data)}) {more} returning id",
        **data,
    )
    return result.scalar_one_or_none()


async def lock(db, table: str, id: UUID, version: int | None = None) -> dict[str, Any]:
    row = await one(db, f"select * from content.{table} where id=:id for update", id=id)
    if version is not None:
        check(version, row["version"])
    return row


async def update(db, table: str, id: UUID, data: dict[str, Any]) -> None:
    data = {k: encode(v) if k in JSON else v for k, v in data.items()}
    await execute(
        db,
        f"update content.{table} set {','.join(k + '=:' + k for k in data)},version=version+1 where id=:id",
        id=id,
        **data,
    )


def revised(model, old, patch) -> dict[str, Any]:
    try:
        return merge(model, old, patch)
    except ValidationError as exc:
        error = exc.errors()[0]
        where = ".".join(map(str, error["loc"]))
        message = error["msg"].removeprefix("Value error, ")
        raise HTTPException(422, f"{where}: {message}" if where else message)


async def load_voice(db) -> dict[str, Any]:
    return (
        await first(db, f"select {VOICE} from content.voice_profiles")
        or VoiceInput.model_validate({}).model_dump()
    )


async def source_text(db, id: UUID) -> str:
    """Only an artifact that the owner approved for SIGNAL. Anything else is 403."""
    data, _ = await read_artifact(db, id, "signal")
    return data[:MOST_SOURCE].decode(errors="replace")


# Checking a draft. Every path that can change an approval ends here.


def blockers(draft: dict[str, Any]) -> list[dict[str, Any]]:
    """Why the draft may not be published yet. Names records, quotes no text."""
    found: list[dict[str, Any]] = []

    def add(kind, text, id=None):
        found.append({"kind": kind, "text": text, "id": id})

    if not draft["blocks"]:
        add("empty", "The draft is empty")
    for b in draft["blocks"]:
        if not b["text"].strip():
            add("empty", "A block is empty", b["id"])
    for c in draft["claims"]:
        if c["status"] == "open":
            add("claim", "Confirm this statement", c["id"])
        elif c["status"] == "stale":
            add("claim", "This statement changed. Confirm it again", c["id"])
    for f in draft["flags"]:
        if f["blocking"]:
            add("flag", f["label"], f["id"])
    if draft["privacy"] != "ok_to_publish":
        text = (
            "This is marked as private"
            if draft["privacy"] == "private"
            else "Say whether this may be published"
        )
        add("privacy", text)
    return found


SOURCES = "select artifact_id,private,title,url from content.idea_sources where idea_id=:i order by position"


async def _mismatch(db, claim: dict[str, Any], shared: list[str]) -> list[str]:
    """Numbers the source lacks. Without an artifact there is nothing to compare."""
    if claim["source_artifact_id"]:
        text = await source_text(db, claim["source_artifact_id"])
        return claims.missing_numbers(claim["text"], [text])
    if claim["source_url"] or claim["source_note"] or not shared:
        return []
    return claims.missing_numbers(claim["text"], shared)


async def recheck(db, id: UUID) -> None:
    """Compute claims and flags again, and take back an approval that no longer holds."""
    draft = await lock(db, "drafts", id)
    if draft["status"] == "published":
        return
    blocks = await rows(
        db,
        "select id::text,text,alt_text from content.draft_blocks where draft_id=:i order by position",
        i=id,
    )
    sources = await rows(
        db,
        SOURCES,
        i=draft["idea_id"],
    )
    voice = await load_voice(db)
    await _check_claims(db, id, blocks, sources)
    await _check_flags(db, draft, blocks, sources, voice)
    if draft["status"] == "ready" and blockers((await load(db, [id]))[0]):
        await unready(db, id)


async def unready(db, id: UUID) -> None:
    """Any change to what was approved ends the approval."""
    await execute(
        db,
        "update content.drafts set status='editing',ready_sha256=null,version=version+1 where id=:i and status='ready'",
        i=id,
    )


async def _check_claims(db, id, blocks, sources) -> None:
    shared = [
        await source_text(db, s["artifact_id"]) for s in sources if s["artifact_id"]
    ]
    stored = {
        str(c["id"]): c
        for c in await rows(
            db, "select * from content.claims where draft_id=:i order by position", i=id
        )
    }
    old = [
        claims.Claim(str(c["block_id"]), c["text"], c["status"], key, c["by_owner"])
        for key, c in stored.items()
    ]
    named = [source_note(s["title"], s["url"]) for s in sources if not s["private"]]
    texts = [(b["id"], f"{b['text']}\n{b['alt_text'] or ''}") for b in blocks]
    present = {b["id"] for b in blocks}
    kept = []
    for position, c in enumerate(claims.reconcile(old, texts, named), 1):
        if c.block_id not in present:
            continue
        was = stored.get(c.id or "")
        row = {
            "draft_id": id,
            "block_id": c.block_id,
            "position": position,
            "text": c.text,
            "status": c.status,
        }
        full = (
            was or dict.fromkeys(("source_artifact_id", "source_url", "source_note"))
        ) | row
        row["mismatch"] = await _mismatch(db, full, shared)
        # Another number is missing now, so the earlier confirmation does not cover it.
        if (
            was
            and c.status == "confirmed"
            and not set(row["mismatch"]) <= set(was["mismatch"])
        ):
            row["status"] = "stale"
        if row["status"] != "confirmed":
            row["mismatch_confirmed"] = False
        if was:
            kept.append(was["id"])
            await execute(
                db,
                f"update content.claims set {','.join(f'{k}=:{k}' for k in row)} where id=:id",
                id=was["id"],
                **row,
            )
        else:
            kept.append(await insert(db, "claims", row))
    await execute(
        db,
        "delete from content.claims where draft_id=:i and not(id=any(:kept))",
        i=id,
        kept=kept,
    )


async def _check_flags(db, draft, blocks, sources, voice) -> None:
    limit = voice["x_limit"] if draft["format"] in LIMITED else None
    found = [
        f
        for b in blocks
        for f in flags.find(
            b["id"],
            b["text"],
            b["alt_text"],
            voice["never_words"],
            count(b["text"], limit).over,
        )
    ]
    if any(s["private"] for s in sources):
        found.append(
            flags.Flag("private_source", None, "The idea has a private source")
        )
    # A flag keeps its id and its answer while the flagged text is the same.
    known: dict[tuple, list[dict]] = {}
    for old in await rows(
        db,
        "select * from content.flags where draft_id=:i order by position",
        i=draft["id"],
    ):
        key = (str(old["block_id"] or ""), old["kind"], old["label"], old["fragment"])
        known.setdefault(key, []).append(old)
    await execute(db, "delete from content.flags where draft_id=:i", i=draft["id"])
    for position, f in enumerate(found, 1):
        same = known.get((f.block_id or "", f.kind, f.label, f.fragment))
        was = same.pop(0) if same else {"id": uuid4(), "resolved": False}
        await insert(
            db,
            "flags",
            {
                "id": was["id"],
                "draft_id": draft["id"],
                "block_id": f.block_id,
                "position": position,
                "kind": f.kind,
                "label": f.label,
                "start_at": f.start,
                "end_at": f.end,
                "fragment": f.fragment,
                "blocking": f.blocking,
                "resolved": was["resolved"],
            },
        )


async def save_blocks(db, id: UUID, blocks: list[dict[str, Any]], reason: str) -> bool:
    """Write all blocks as a new version. The same content again changes nothing."""
    draft = await lock(db, "drafts", id)
    old = {
        b["id"]: b
        for b in await rows(
            db,
            "select id,text,alt_text from content.draft_blocks where draft_id=:i order by position",
            i=id,
        )
    }
    if any(b["id"] and b["id"] not in old for b in blocks):
        raise HTTPException(422, "A block belongs to another draft")
    if draft["format"] == "post" and len(blocks) > 1:
        raise HTTPException(422, "A post has one block. Use a thread for more")
    new = [{k: b[k] for k in ("id", "text", "alt_text")} for b in blocks]
    if new == list(old.values()) and draft["status"] != "generating":
        return False
    for position, b in enumerate(new, 1):
        b["id"] = b["id"] or uuid4()
        await execute(
            db,
            """insert into content.draft_blocks(id,draft_id,position,text,alt_text) values(:id,:d,:p,:text,:alt_text)
        on conflict(id) do update set position=excluded.position,text=excluded.text,alt_text=excluded.alt_text""",
            d=id,
            p=position,
            **b,
        )
    sha = fingerprint(draft["format"], [Part(b["text"], b["alt_text"]) for b in new])
    await execute(
        db,
        """insert into content.draft_versions(draft_id,number,reason,sha256,blocks)
    select :d,coalesce(max(number),0)+1,:r,:s,:b from content.draft_versions where draft_id=:d""",
        d=id,
        r=reason,
        s=sha,
        b=encode([{k: b[k] for k in ("text", "alt_text")} for b in new]),
    )
    await update(
        db,
        "drafts",
        id,
        {"status": "editing", "ready_sha256": None, "content_sha256": sha},
    )
    # Claims move to the block that holds their sentence now, before old blocks go.
    ids = [b["id"] for b in new]
    shown = [
        {"id": str(b["id"])} | {k: b[k] for k in ("text", "alt_text")} for b in new
    ]
    sources = await rows(
        db,
        SOURCES,
        i=draft["idea_id"],
    )
    await _check_claims(db, id, shown, sources)
    await execute(
        db,
        "delete from content.draft_blocks where draft_id=:i and not(id=any(:ids))",
        i=id,
        ids=ids,
    )
    await execute(
        db,
        """update content.proposals p set status='stale' where draft_id=:i and status in ('generating','open')
    and not exists(select 1 from content.draft_blocks b where b.id=p.block_id
      and encode(sha256(convert_to(b.text,'UTF8')),'hex')=p.block_sha256)""",
        i=id,
    )
    await recheck(db, id)
    return True


# Reading drafts

FAILED = """case when d.status='generating' and (select r.status from core.jobs q join core.runs r on r.id=q.run_id
    where r.kind='content_draft' and q.payload->>'draft_id'=d.id::text order by r.created_at desc limit 1) in ('failed','cancelled')
    then 'failed' else d.status end status"""
TITLE = """coalesce(i.title,(select nullif(btrim(left(split_part(ltrim(b.text,E' \\r\\n\\t'),E'\\n',1),120)),'') from content.draft_blocks b
    where b.draft_id=d.id order by b.position limit 1),'Untitled draft') title"""


async def load(db, ids: list[Any]) -> list[dict[str, Any]]:
    """Full drafts in the given order, with a fixed number of queries."""
    found = {
        d["id"]: d
        for d in await rows(
            db,
            f"""select d.id,d.version,d.idea_id,{TITLE},d.format,{FAILED},coalesce(i.privacy,d.privacy) privacy,d.hooks,d.chosen_hook_id,
      d.content_sha256,d.ready_sha256,d.provider,d.model,d.is_mock,d.run_id,d.created_at,d.updated_at,d.is_demo
      from content.drafts d left join content.ideas i on i.id=d.idea_id where d.id=any(:ids)""",
            ids=ids,
        )
    }
    limit = (await load_voice(db))["x_limit"]
    parts = {
        "blocks": "select draft_id,id,text,alt_text from content.draft_blocks where draft_id=any(:ids) order by position",
        "claims": """select draft_id,id,block_id,text,kind,status,mismatch,
      case when num_nonnulls(source_artifact_id,source_url,source_note)>0 then
        jsonb_build_object('artifact_id',source_artifact_id,'url',source_url,'note',source_note) end source
      from content.claims where draft_id=any(:ids) order by position""",
        "flags": """select draft_id,id,kind,block_id,start_at "start",end_at "end",label,blocking,resolved
      from content.flags where draft_id=any(:ids) order by position""",
        "versions": "select draft_id,number,created_at,reason,sha256 from content.draft_versions where draft_id=any(:ids) order by number",
    }
    for d in found.values():
        d.update({name: [] for name in parts})
    for name, sql in parts.items():
        for r in await rows(db, sql, ids=list(found)):
            found[r.pop("draft_id")][name].append(r)
    for d in found.values():
        for b in d["blocks"]:
            b["count"] = vars(
                count(b["text"], limit if d["format"] in LIMITED else None)
            )
        listed: dict[Any, set[str]] = {}
        for c in d["claims"]:
            if c["status"] != "reworded":
                listed.setdefault(c["block_id"], set()).add(c["text"])
        d["unlisted"] = [
            {"block_id": b["id"], "start": s.start, "end": s.end}
            for b in d["blocks"]
            for s in claims.unlisted(b["text"], listed.get(b["id"], set()))
        ]
        d["blockers"] = blockers(d)
    return [found[i] for i in ids if i in found]


async def get_draft(db, id: UUID) -> dict[str, Any]:
    found = await load(db, [id])
    if not found:
        raise HTTPException(404, "Record not found")
    return found[0]


async def editable(db, id: UUID, version: int | None = None) -> dict[str, Any]:
    """Takes the content lock, then returns a draft whose text may change."""
    await exclusive(db)
    draft = await lock(db, "drafts", id, version)
    shown = (await get_draft(db, id))["status"]
    if shown == "generating":
        raise HTTPException(
            409,
            {"code": "invalid_state", "message": "This draft is still being written"},
        )
    if shown == "published":
        raise HTTPException(
            409,
            {
                "code": "invalid_state",
                "message": "This draft is published, so its approved text is kept",
            },
        )
    return draft


NAMES = {"post": "Post", "thread": "Thread", "log": "Log", "linkedin": "LinkedIn post"}


async def note(db, action: str, kind: str, id: UUID, text: str) -> None:
    """Activity names no title: a title can be private."""
    await audit(db, action, kind, id, text)
