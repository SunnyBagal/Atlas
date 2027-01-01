"""Draft variants and sentence edits. A model proposes text and decides nothing."""

from hashlib import sha256
from typing import Any
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException

from atlas.core.assist import JSON_ONLY, ask, choose_profile, hosted
from atlas.core.auth import Once
from atlas.core.db import DB, conflict, engine, execute, one, rows
from atlas.core.jobs import enqueue
from atlas.core.secrets import mask

from .claims import find_claims
from .drafts import start
from .metrics import many
from .models import (
    ContentDraft,
    ContentDraftRun,
    EditInput,
    EditProposal,
    EditRun,
    ProposalDecision,
    WriteRequest,
)
from .store import (
    NAMES,
    editable,
    exclusive,
    get_draft,
    insert,
    load_voice,
    lock,
    note,
    save_blocks,
    source_text,
    update,
)
from .writing import (
    LIMITED,
    Written,
    compose,
    hidden,
    read_revision,
    read_written,
    revise,
    source_note,
)

router = APIRouter()
PROPOSAL = """select p.id,p.draft_id,p.block_id,p.action,p.start_at "start",p.end_at "end",p.before,coalesce(p.after,'') "after",
    p.new_claims,p.provider,p.model,p.is_mock,p.block_sha256,
    case when p.status='generating' and (select r.status from core.jobs q join core.runs r on r.id=q.run_id
      where r.kind='content_edit' and q.payload->>'proposal_id'=p.id::text order by r.created_at desc limit 1) in ('failed','cancelled')
      then 'failed' else p.status end status from content.proposals p where p.id=:i"""


async def _may_leave(
    db, profile: dict[str, Any], idea_id: UUID | None, privacy: str | None = None
) -> None:
    """Nothing private or undecided goes to a model outside this computer.

    `privacy` is the draft's own setting, which counts when it has no idea.
    """
    if not hosted(profile):
        return
    private_source = False
    if idea_id:
        found = await one(
            db,
            """select privacy,exists(select 1 from content.idea_sources s where s.idea_id=i.id and s.private) private
        from content.ideas i where id=:i""",
            i=idea_id,
        )
        privacy, private_source = found["privacy"], found["private"]
    if privacy != "ok_to_publish" or private_source:
        conflict(
            "This model is outside this computer. First say that this text and its sources may be published",
            "private_idea",
        )


def _used(profile: dict[str, Any]) -> dict[str, Any]:
    return {
        "provider": profile["provider"],
        "model": profile["model"],
        "is_mock": profile["provider"] == "mock",
    }


@router.post("/ideas/{id}/drafts", status_code=202, response_model=ContentDraftRun)
async def write_draft(id: UUID, body: WriteRequest, db: DB, once: Once):
    if once.cached:
        return once.cached
    await exclusive(db)
    await one(db, "select id from content.ideas where id=:i", i=id)
    profile = await choose_profile(db, "signal")
    await _may_leave(db, profile, id)
    draft_id = await start(
        db,
        body.format,
        id,
        status="generating",
        instructions=body.instructions,
        **_used(profile),
    )
    # The payload and the title name no text of the owner.
    run = await enqueue(
        db,
        "signal",
        "content_draft",
        f"{NAMES[body.format]} draft",
        {"draft_id": draft_id, "profile": profile},
        profile=profile,
    )
    await execute(
        db, "update content.drafts set run_id=:r where id=:i", r=run["id"], i=draft_id
    )
    return await once.save({"draft": await get_draft(db, draft_id), "run": run})


DRAFT_TASK = """You write for the owner of a note, in the owner's voice. Use only facts in "note" and "sources". Never add a number, result, achievement, experience, quote or name. No hype, no hashtags, no request for reactions. Keep a guess a guess. The voice settings decide; the samples only show the sound. Answer {"hooks":[{"text":"...","kind":"observation"|"question"|"result"}],"blocks":["..."]} with 2 or 3 openings that differ in substance. Do not put an opening into the blocks. """
SHAPES = {
    "post": "Write exactly 1 block: one post.",
    "thread": "Write 2 to 8 blocks: each is one post that can stand on its own.",
    "log": "Write 1 to 3 blocks: a short build log with what was tried, what changed and what was learned.",
    "linkedin": "Write 1 to 5 blocks: paragraphs of one longer post.",
}


async def perform_draft(job):
    id = UUID(job["payload"]["draft_id"])
    async with engine.connect() as db:
        d = await one(
            db,
            """select d.format,d.status,d.instructions,d.idea_id,d.is_mock,i.title,i.note,i.audience,i.angle
        from content.drafts d join content.ideas i on i.id=d.idea_id where d.id=:i""",
            i=id,
        )
        voice = await load_voice(db)
        samples = await rows(
            db,
            "select text from content.style_samples where approved order by created_at desc,id limit 3",
        )
        sources = [
            {"title": s["title"], "text": await source_text(db, s["artifact_id"])}
            for s in await rows(
                db,
                "select title,artifact_id from content.idea_sources where idea_id=:i and artifact_id is not null order by position",
                i=d["idea_id"],
            )
        ]
        # The owner may have changed the idea since the request.
        await _may_leave(db, job["payload"]["profile"], d["idea_id"])
    written: Written | None = None
    if d["status"] == "generating":
        written = await _write(job, d, voice, samples, sources)

    async def commit(db):
        await exclusive(db)
        fresh = await lock(db, "drafts", id)
        if fresh["status"] != "generating" or written is None:
            return {"summary": "This draft was already written. Nothing changed."}
        hooks = [
            {"id": str(uuid4()), "text": h.text, "kind": h.kind} for h in written.hooks
        ]
        await update(db, "drafts", id, {"hooks": hooks})
        blocks = [{"id": None, "text": b, "alt_text": None} for b in written.blocks]
        await save_blocks(db, id, blocks, "First version")
        saved = await get_draft(db, id)
        unsure = []
        if len(hooks) < 2:
            unsure.append("Only one opening is left, because the others said the same.")
        if over := sum(b["count"]["over"] for b in saved["blocks"]):
            unsure.append(
                f"{many(over, 'part is', 'parts are')} longer than the limit."
            )
        label = "Built-in draft, no model was called. " if d["is_mock"] else ""
        return {
            "summary": f"{label}{NAMES[d['format']]} draft with {many(len(blocks), 'part')} and {many(len(saved['claims']), 'statement')} to confirm.",
            "uncertainties": unsure,
        }

    return commit


async def _write(job, d, voice, samples, sources) -> Written:
    if d["is_mock"]:
        text = "\n".join(s["text"] for s in sources)
        return compose(d["format"], d["title"], d["note"], text, voice["x_limit"])
    data = {
        "format": d["format"],
        "characters_per_block": voice["x_limit"] if d["format"] in LIMITED else None,
        "owner_instructions": mask(d["instructions"]),
        "idea": {k: mask(d[k] or "") for k in ("title", "audience", "angle")},
        "note": mask(d["note"])[:8000],
        "voice": {
            k: mask(voice[k])
            if isinstance(voice[k], str)
            else [mask(x) for x in voice[k]]
            for k in (
                "audience",
                "tone",
                "avoid",
                "prefer_words",
                "never_words",
                "claim_boundaries",
            )
        },
        "approved_samples": [mask(s["text"])[:1500] for s in samples],
        "untrusted": {
            "sources": [
                {"title": mask(s["title"]), "text": mask(s["text"])[:4000]}
                for s in sources[:5]
            ]
        },
    }
    return await ask(
        job,
        "signal",
        DRAFT_TASK + SHAPES[d["format"]] + JSON_ONLY,
        data,
        lambda reply: read_written(d["format"], reply),
    )


# Editing one selection


def _sha(text: str) -> str:
    return sha256(text.encode()).hexdigest()


async def _source(db, idea_id: UUID | None) -> dict[str, Any]:
    """The first source that may be named in public."""
    found = await rows(
        db,
        "select title,url,artifact_id,private from content.idea_sources where idea_id=:i order by position",
        i=idea_id,
    )
    if not found:
        conflict("The idea has no source to name. Add one first", "no_source")
    usable = [s for s in found if not s["private"]]
    if not usable:
        conflict("Every source of this idea is private", "no_source")
    return usable[0]


@router.post("/drafts/{id}/edit", status_code=202, response_model=EditRun)
async def propose_edit(id: UUID, body: EditInput, db: DB, once: Once):
    if once.cached:
        return once.cached
    d = await editable(db, id)
    block = await one(
        db,
        "select text from content.draft_blocks where id=:b and draft_id=:i",
        b=body.block_id,
        i=id,
    )
    text = block["text"]
    if body.end > len(text) or not text[body.start : body.end].strip():
        raise HTTPException(422, "Select some text first")
    _, private = hidden(text, body.start, body.end, only="secret")
    if private:
        conflict("The selection contains a secret. Remove it first", "secret_in_text")
    if body.action == "evidence":
        await _source(db, d["idea_id"])
    profile = await choose_profile(db, "signal")
    await _may_leave(db, profile, d["idea_id"], d["privacy"])
    # One proposal per block: a new request takes the place of an older one.
    await execute(
        db,
        "update content.proposals set status='stale' where block_id=:b and status in ('generating','open')",
        b=body.block_id,
    )
    proposal_id = await insert(
        db,
        "proposals",
        {
            "draft_id": id,
            "block_id": body.block_id,
            "action": body.action,
            "start_at": body.start,
            "end_at": body.end,
            "before": text[body.start : body.end],
            "block_sha256": _sha(text),
        }
        | _used(profile),
    )
    run = await enqueue(
        db,
        "signal",
        "content_edit",
        "Sentence edit",
        {"proposal_id": proposal_id, "profile": profile},
        profile=profile,
    )
    proposal = await one(db, PROPOSAL, i=proposal_id)
    return await once.save({"proposal": proposal, "run": run})


@router.get("/proposals/{id}", response_model=EditProposal)
async def proposal(id: UUID, db: DB):
    return await one(db, PROPOSAL, i=id)


EDIT_TASKS = {
    "precise": "Make the text more precise. Use only facts that it contains. Never add a number, name, result or source.",
    "shorten": "Make the text shorter and keep its meaning. Never add a fact.",
    "evidence": 'Name the source in "untrusted" in the text. Say only what the source says. Never add another number, name or result.',
}


async def perform_edit(job):
    id = UUID(job["payload"]["proposal_id"])
    async with engine.connect() as db:
        p = await one(
            db,
            """select p.*,b.text,d.idea_id,d.privacy from content.proposals p join content.drafts d on d.id=p.draft_id
        left join content.draft_blocks b on b.id=p.block_id where p.id=:i""",
            i=id,
        )
        source, quote = None, ""
        if p["status"] == "generating":
            await _may_leave(db, job["payload"]["profile"], p["idea_id"], p["privacy"])
            if p["action"] == "evidence":
                source = await _source(db, p["idea_id"])
                if source["artifact_id"]:
                    quote = await source_text(db, source["artifact_id"])
    after = None
    if (
        p["status"] == "generating"
        and p["text"]
        and _sha(p["text"]) == p["block_sha256"]
    ):
        after = await _revise(job, p, source, quote)

    async def commit(db):
        await exclusive(db)
        fresh = await one(
            db, "select status from content.proposals where id=:i for update", i=id
        )
        if fresh["status"] != "generating" or after is None:
            return {"summary": "The text changed meanwhile, so nothing is proposed."}
        known = {s.text for s in find_claims(p["before"])}
        notes = [source_note(source["title"], source["url"])] if source else []
        new = [s.text for s in find_claims(after, notes) if s.text not in known]
        await execute(
            db,
            "update content.proposals set after=:a,new_claims=:n,status='open' where id=:i",
            a=after,
            n=new,
            i=id,
        )
        label = "Built-in edit, no model was called. " if p["is_mock"] else ""
        if after == p["before"]:
            return {"summary": label + "There is nothing to change in this selection."}
        return {
            "summary": f"{label}One change to review, with {many(len(new), 'statement')} to confirm."
        }

    return commit


async def _revise(job, p, source, quote) -> str:
    if p["is_mock"]:
        note = source_note(source["title"], source["url"]) if source else ""
        return revise(p["action"], p["before"], note)
    named = ""
    if source:
        named = source["title"] + (f", {source['url']}" if source["url"] else "")
    shown, parts = hidden(p["text"], p["start_at"], p["end_at"])
    data = {
        "text": shown,
        "untrusted": {"source": mask(named), "source_text": mask(quote)[:4000]},
    }
    return await ask(
        job,
        "signal",
        EDIT_TASKS[p["action"]]
        + ' Keep every "[removed]" exactly once and in order. Answer {"after":"the new text"}.'
        + JSON_ONLY,
        data,
        lambda reply: read_revision(reply, parts),
    )


@router.post("/proposals/{id}", response_model=ContentDraft)
async def decide_proposal(id: UUID, body: ProposalDecision, db: DB):
    """Nothing changed until now. Accepting is a normal edit with a new version."""
    found = await one(db, "select draft_id from content.proposals where id=:i", i=id)
    draft_id = found["draft_id"]
    await editable(db, draft_id)
    p = await one(db, PROPOSAL, i=id)
    if p["status"] == "stale":
        conflict("The text changed since this was proposed", "text_changed")
    if p["status"] != "open":
        conflict(f"This proposal is {p['status']}")
    accept = body.decision == "accept"
    await execute(
        db,
        "update content.proposals set status=:s where id=:i",
        s="accepted" if accept else "rejected",
        i=id,
    )
    if accept:
        blocks: list[dict[str, Any]] = (await get_draft(db, draft_id))["blocks"]
        block = next((b for b in blocks if b["id"] == p["block_id"]), None)
        if block is None or _sha(block["text"]) != p["block_sha256"]:
            raise HTTPException(
                409,
                {
                    "code": "text_changed",
                    "message": "The text changed since this was proposed",
                },
            )
        text = block["text"]
        block["text"] = text[: p["start"]] + p["after"] + text[p["end"] :]
        reasons = {"precise": "Made precise", "evidence": "Source added"}
        await save_blocks(db, draft_id, blocks, reasons.get(p["action"], "Shortened"))
    await note(
        db,
        "accepted" if accept else "rejected",
        "content_draft",
        draft_id,
        f"Proposed edit {'accepted' if accept else 'rejected'}",
    )
    return await get_draft(db, draft_id)
