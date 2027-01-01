"""What SIGNAL's chat may see.

A chat model may be outside this computer, so only an idea that the owner marked
"ok to publish", without private sources, is readable. Everything is masked.
"""

from typing import Any
from uuid import UUID

from fastapi import HTTPException

from atlas.core.db import first, one, rows
from atlas.core.secrets import mask

from .drafts import has_open
from .ideas import INBOX, get_idea
from .metrics import many
from .publishing import analytics, get_publication
from .store import get_draft, load_voice, today

OPEN = """i.privacy='ok_to_publish' and not exists(select 1 from content.idea_sources s where s.idea_id=i.id and s.private)"""


def _refuse() -> None:
    raise HTTPException(
        403, "Chat can read this only after you say that it may be published"
    )


async def read_idea(id: UUID | None, db):
    i = await get_idea(db, id)  # type: ignore[arg-type]
    if i["privacy"] != "ok_to_publish" or any(s["private"] for s in i["sources"]):
        _refuse()
    return {
        "id": i["id"],
        "status": i["status"],
        "topic": i["topic"],
        **{k: mask(i[k] or "") for k in ("title", "note", "audience", "angle")},
        "sources": [
            {
                "kind": s["kind"],
                "title": mask(s["title"]),
                "from_agent": s["from_agent"],
            }
            for s in i["sources"]
        ],
    }


async def read_draft(id: UUID | None, db):
    d = await get_draft(db, id)  # type: ignore[arg-type]
    if d["privacy"] != "ok_to_publish" or any(
        f["kind"] == "private_source" for f in d["flags"]
    ):
        _refuse()
    return {
        "id": d["id"],
        "title": mask(d["title"]),
        "format": d["format"],
        "status": d["status"],
        "blocks": [
            {"text": mask(b["text"])[:1500], "count": b["count"]}
            for b in d["blocks"][:25]
        ],
        "claims": [
            {"text": mask(c["text"]), "kind": c["kind"], "status": c["status"]}
            for c in d["claims"][:40]
        ],
        "blockers": [b["text"] for b in d["blockers"]],
        "sentences_nobody_checked": len(d["unlisted"]),
    }


async def read_publication(id: UUID | None, db):
    """The public facts of a post. Its title may come from a private idea."""
    p = await get_publication(db, id)  # type: ignore[arg-type]
    last = await first(
        db,
        """select measured_on,impressions,likes,replies,reposts,clicks from content.metric_snapshots
    where publication_id=:i order by measured_on desc limit 1""",
        i=id,
    )
    names = ("id", "platform", "url", "published_on", "text_changed", "format")
    return {k: p[k] for k in names} | {"latest": last}


async def read_ideas(id: UUID | None, db):
    if id:
        return await read_idea(id, db)
    found = await rows(
        db,
        f"select i.id,i.title,i.status,i.topic from content.ideas i where i.status<>'dropped' and {OPEN} order by i.created_at desc,i.id limit 25",
    )
    return {
        "items": [i | {"title": mask(i["title"])} for i in found],
        "note": "Ideas that are private or not decided yet are left out.",
    }


async def read_drafts(id: UUID | None, db):
    if id:
        return await read_draft(id, db)
    found = await rows(
        db,
        f"""select d.id,i.title,d.format,d.status from content.drafts d join content.ideas i on i.id=d.idea_id
    where {OPEN} order by d.updated_at desc,d.id limit 25""",
    )
    return {
        "items": [d | {"title": mask(d["title"])} for d in found],
        "note": "Drafts that are private or not decided yet are left out.",
    }


async def read_results(id: UUID | None, db):
    """Rates with their counts and limits, without titles."""
    a: dict[str, Any] = await analytics(db, None, None, None)
    return {
        "posts": [
            {
                "publication_id": p["publication"]["id"],
                "published_on": p["publication"]["published_on"],
                "format": p["publication"]["format"],
                "engagement": p["engagement"],
            }
            for p in a["posts"][-20:]
        ],
        "groups": a["groups"],
        "comparison": a["comparison"],
        "notes": a["notes"],
    }


async def read_voice(id: UUID | None, db):
    """Claim boundaries and things to avoid stay out: they can name private matters."""
    v = await load_voice(db)
    return {k: v[k] for k in ("audience", "topics", "tone", "posts_per_week")}


async def next_actions(db) -> list[dict]:
    """Counts only: Home shows them outside SIGNAL, so no title is given."""

    def action(title, detail, href="/signal"):
        return {"agent": "signal", "title": title, "detail": detail, "href": href}

    out = []
    n = await has_open(db)
    if n["ready"]:
        out.append(
            action(
                "Post an approved draft",
                f"{n['ready']} ready to copy. ATLAS does not post",
            )
        )
    if await first(db, f"select h.id {INBOX} limit 1"):
        out.append(action("Use shared work", "Approved work is in the inbox"))
    if n["editing"]:
        out.append(action("Finish a draft", f"{n['editing']} being edited"))
    unmeasured = await one(
        db,
        """select count(*)::int n from content.publications p where p.published_on<=cast(:d as date)-7
    and not exists(select 1 from content.metric_snapshots m where m.publication_id=p.id)""",
        d=await today(db),
    )
    if unmeasured["n"]:
        out.append(
            action(
                "Import results",
                f"{many(unmeasured['n'], 'post has', 'posts have')} no numbers yet",
            )
        )
    if not await first(db, "select id from content.ideas limit 1"):
        out.append(action("Save a first idea", "A note about something you learned"))
    return out
