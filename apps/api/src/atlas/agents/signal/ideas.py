"""Voice profile, writing samples, ideas and the inbox of accepted handoffs."""

from typing import Any
from uuid import UUID

from fastapi import APIRouter, HTTPException

from atlas.core.auth import Once
from atlas.core.db import DB, Page, check, conflict, execute, first, one, rows
from atlas.core.models import ListPage
from atlas.core.records import ART

from .models import (
    ContentIdea,
    ContentInboxItem,
    IdeaFields,
    IdeaInput,
    IdeaPatch,
    IdeaSourceInput,
    IdeaStatus,
    SampleInput,
    SamplePage,
    SamplePatch,
    StyleSample,
    VoiceInput,
    VoiceProfile,
)
from .store import (
    exclusive,
    insert,
    load_voice,
    lock,
    note,
    recheck,
    revised,
    source_text,
    update,
)
from .voice import Sample, conflicts, missing
from .writing import similar

router = APIRouter()
SAMPLE = ",".join(StyleSample.model_fields)
IDEA = "id,version,title,note,audience,angle,topic,privacy,status,duplicate_of,created_at,is_demo"
SOURCE = "idea_id,id,kind,title,artifact_id,url,from_agent,private"


async def _voice(db) -> dict[str, Any]:
    voice = await load_voice(db)
    n = await one(db, "select count(*) n from content.style_samples where approved")
    return voice | {"completeness": {"missing": missing(voice, n["n"])}}


@router.get("/voice", response_model=VoiceProfile)
async def voice(db: DB):
    return await _voice(db)


@router.put("/voice", response_model=VoiceProfile)
async def save_voice(body: VoiceInput, db: DB):
    await exclusive(db)
    old = await load_voice(db)
    check(body.version, old["version"])
    data = body.model_dump(exclude={"version"})
    if old["version"] == 0:
        id = await insert(db, "voice_profiles", data)
    else:
        id = (await one(db, "select id from content.voice_profiles"))["id"]
        await update(db, "voice_profiles", id, data)
    # The limit and the banned words decide flags, so an approval may end here.
    for d in await rows(
        db, "select id from content.drafts where status<>'published' order by id"
    ):
        await recheck(db, d["id"])
    await note(db, "updated", "voice", id, "Voice profile saved")
    return await _voice(db)


@router.get("/samples", response_model=SamplePage)
async def samples(db: DB, page: Page):
    found = await page.query(
        db, f"select {SAMPLE} from content.style_samples order by created_at desc,id"
    )
    approved = await rows(
        db,
        "select id::text,text from content.style_samples where approved order by created_at,id",
    )
    never = (await load_voice(db))["never_words"]
    return found | {
        "conflicts": [
            vars(c)
            for c in conflicts([Sample(s["id"], s["text"]) for s in approved], never)
        ]
    }


@router.post("/samples", response_model=StyleSample)
async def add_sample(body: SampleInput, db: DB):
    id = await insert(db, "style_samples", body.model_dump())
    await note(db, "created", "sample", id, "Writing sample saved")
    return await one(
        db, f"select {SAMPLE} from content.style_samples where id=:i", i=id
    )


@router.patch("/samples/{id}", response_model=StyleSample)
async def approve_sample(id: UUID, body: SamplePatch, db: DB):
    found = await one(
        db,
        f"update content.style_samples set approved=:a where id=:i returning {SAMPLE}",
        i=id,
        a=body.approved,
    )
    state = "approved" if body.approved else "no longer approved"
    await note(db, "updated", "sample", id, f"Writing sample {state}")
    return found


@router.delete("/samples/{id}", status_code=204)
async def delete_sample(id: UUID, db: DB):
    await one(db, "delete from content.style_samples where id=:i returning id", i=id)
    await note(db, "deleted", "sample", id, "Writing sample deleted")


# Ideas


async def with_sources(db, ideas: list[dict[str, Any]]) -> list[dict[str, Any]]:
    by_id: dict[Any, dict[str, Any]] = {i["id"]: i | {"sources": []} for i in ideas}
    for s in await rows(
        db,
        f"select {SOURCE} from content.idea_sources where idea_id=any(:ids) order by position",
        ids=list(by_id),
    ):
        by_id[s.pop("idea_id")]["sources"].append(s)
    return list(by_id.values())


async def get_idea(db, id: UUID) -> dict[str, Any]:
    found = await one(db, f"select {IDEA} from content.ideas where id=:i", i=id)
    return (await with_sources(db, [found]))[0]


@router.get("/ideas", response_model=ListPage[ContentIdea])
async def ideas(db: DB, page: Page, status: IdeaStatus | None = None, q: str = ""):
    found: dict[str, Any] = await page.query(
        db,
        f"""select {IDEA} from content.ideas where status=coalesce(:s,status)
    and strpos(lower(title||' '||note),lower(:q))>0 order by created_at desc,id""",
        s=status,
        q=q,
    )
    return found | {"items": await with_sources(db, found["items"])}


@router.get("/ideas/{id}", response_model=ContentIdea)
async def idea(id: UUID, db: DB):
    return await get_idea(db, id)


async def _topic(db, topic: str | None) -> None:
    if topic is not None and topic not in (await load_voice(db))["topics"]:
        raise HTTPException(
            422,
            {
                "code": "unknown_topic",
                "message": "Choose a topic of the voice profile, or add it there first",
            },
        )


async def _add_source(db, idea_id, position: int, s: IdeaSourceInput, new: bool):
    sender = None
    private = bool(s.private)
    if s.artifact_id:
        await source_text(db, s.artifact_id)  # 403 unless it was approved for SIGNAL
        found = await one(
            db, "select agent from core.artifacts where id=:i", i=s.artifact_id
        )
        sender = found["agent"]
        # Another agent's work is private until the owner says otherwise later.
        if sender != "signal" and (new or s.private is None):
            private = True
    await insert(
        db,
        "idea_sources",
        {
            "idea_id": idea_id,
            "position": position,
            "kind": s.kind,
            "title": s.title,
            "artifact_id": s.artifact_id,
            "url": s.url,
            "from_agent": sender,
            "private": private,
        },
    )


def _single(sources: list[IdeaSourceInput]) -> None:
    ids = [s.artifact_id for s in sources if s.artifact_id]
    if len(ids) != len(set(ids)):
        raise HTTPException(422, "An artifact is named twice")


async def _used(db, sources: list[IdeaSourceInput], but: UUID | None = None):
    """The idea that already has one of these artifacts."""
    return await first(
        db,
        """select idea_id from content.idea_sources where artifact_id=any(:ids)
    and idea_id is distinct from cast(:but as uuid) order by created_at,id limit 1""",
        ids=[s.artifact_id for s in sources if s.artifact_id],
        but=but,
    )


@router.post("/ideas", response_model=ContentIdea)
async def add_idea(body: IdeaInput, db: DB, once: Once):
    if once.cached:
        return once.cached
    await exclusive(db)
    _single(body.sources)
    for s in body.sources:
        if s.artifact_id:
            await source_text(db, s.artifact_id)
    if used := await _used(db, body.sources):
        return await once.save(await get_idea(db, used["idea_id"]))
    await _topic(db, body.topic)
    alike = next(
        (
            i["id"]
            for i in await rows(
                db,
                "select id,title from content.ideas where status<>'dropped' order by created_at,id",
            )
            if similar(i["title"], body.title)
        ),
        None,
    )
    if alike and not body.allow_similar:
        raise HTTPException(
            409,
            {
                "code": "similar",
                "message": "An idea with a similar title exists. Open it, or save this one too",
                "details": {"id": str(alike)},
            },
        )
    data = body.model_dump(exclude={"sources", "allow_similar"})
    id = await insert(db, "ideas", data | {"duplicate_of": alike})
    for position, s in enumerate(body.sources, 1):
        await _add_source(db, id, position, s, new=True)
    await note(db, "created", "idea", id, "Idea saved")
    return await once.save(await get_idea(db, id))


async def _replace_sources(db, id: UUID, sources: list[IdeaSourceInput]) -> None:
    _single(sources)
    old = {
        s["id"]: s
        for s in await rows(
            db, "select * from content.idea_sources where idea_id=:i", i=id
        )
    }
    if used := await _used(db, sources, id):
        raise HTTPException(
            409,
            {
                "code": "duplicate",
                "message": "Another idea already uses this artifact",
                "details": {"id": str(used["idea_id"])},
            },
        )
    kept = [s.id for s in sources if s.id]
    if len(kept) != len(set(kept)) or not set(kept) <= old.keys():
        raise HTTPException(422, "A source does not belong to this idea")
    gone = [s for key, s in old.items() if key not in kept]
    await execute(
        db,
        "delete from content.idea_sources where id=any(:ids)",
        ids=[s["id"] for s in gone],
    )
    for position, s in enumerate(sources, 1):
        if not s.id:
            await _add_source(db, id, position, s, new=False)
            continue
        was = old[s.id]
        if (s.kind, s.artifact_id) != (was["kind"], was["artifact_id"]):
            raise HTTPException(422, "Remove this source and add a new one")
        await execute(
            db,
            "update content.idea_sources set position=:p,title=:t,url=:u,private=coalesce(:x,private) where id=:i",
            i=s.id,
            p=position,
            t=s.title,
            u=s.url,
            x=s.private,
        )
    # A claim that leaned on a removed source must be confirmed again.
    still = {s.artifact_id for s in sources}
    lost = [s["artifact_id"] for s in gone if s["artifact_id"] not in {None, *still}]
    await execute(
        db,
        """update content.claims c set source_artifact_id=null,mismatch_confirmed=false,
      status=case c.status when 'confirmed' then 'stale' else c.status end
    from content.drafts d where d.id=c.draft_id and d.idea_id=:i and d.status<>'published' and c.source_artifact_id=any(:lost)""",
        i=id,
        lost=lost,
    )


@router.patch("/ideas/{id}", response_model=ContentIdea)
async def edit_idea(id: UUID, body: IdeaPatch, db: DB):
    await exclusive(db)
    old = await lock(db, "ideas", id, body.version)
    fields = IdeaPatch.model_construct(
        body.model_fields_set - {"sources"}, **body.model_dump(exclude={"sources"})
    )
    data = revised(IdeaFields, old, fields)
    if data["topic"] != old["topic"]:
        await _topic(db, data["topic"])
    if body.sources is not None:
        await _replace_sources(db, id, body.sources)
    await update(db, "ideas", id, data)
    for d in await rows(
        db,
        "select id from content.drafts where idea_id=:i and status<>'published' order by id",
        i=id,
    ):
        await recheck(db, d["id"])
    await note(db, "updated", "idea", id, "Idea updated")
    return await get_idea(db, id)


@router.delete("/ideas/{id}", status_code=204)
async def delete_idea(id: UUID, db: DB):
    await exclusive(db)
    await lock(db, "ideas", id)
    if await first(db, "select id from content.drafts where idea_id=:i limit 1", i=id):
        conflict("This idea has drafts. Delete them first, or drop the idea")
    await execute(db, "delete from content.ideas where id=:i", i=id)
    await note(db, "deleted", "idea", id, "Idea deleted")


INBOX = """from core.handoffs h join core.approvals p on p.id=h.approval_id and p.status='approved'
    join core.handoff_artifacts x on x.handoff_id=h.id join core.artifacts a on a.id=x.artifact_id
    where h.recipient='signal' and h.status in ('accepted','completed') and h.hop_count=1
    and not exists(select 1 from content.idea_sources s where s.artifact_id=a.id)"""


@router.get("/inbox", response_model=ListPage[ContentInboxItem])
async def inbox(db: DB, page: Page):
    found: dict[str, Any] = await page.query(
        db,
        f"""select h.id handoff_id,h.sender as "from",h.note,array_agg(a.id order by a.id) ids {INBOX}
    group by h.id order by h.created_at desc,h.id""",
    )
    ids = [i for item in found["items"] for i in item["ids"]]
    known = {
        a["id"]: a
        for a in await rows(
            db, f"select {ART} from core.artifacts where id=any(:ids)", ids=ids
        )
    }
    for item in found["items"]:
        item["artifacts"] = [known[i] for i in item.pop("ids")]
    return found
