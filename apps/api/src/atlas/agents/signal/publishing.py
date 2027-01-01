"""What the owner published and planned, and how it did. ATLAS posts nothing."""

from datetime import date, timedelta
from typing import Annotated, Any
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import text

from atlas.core.db import DB, Page, conflict, execute, first, one, rows
from atlas.core.models import ListPage

from . import metrics
from .links import Post, parse
from .models import (
    ContentAnalytics,
    ContentExperiment,
    Day,
    EditorialCalendar,
    EditorialSlot,
    ExperimentInput,
    ExperimentPatch,
    MetricFile,
    MetricRows,
    ParsedMetrics,
    Publication,
    PublicationInput,
    SavedMetrics,
    SavedSnapshot,
    SlotFields,
    SlotPatch,
)
from .store import (
    TITLE,
    exclusive,
    get_draft,
    insert,
    load_voice,
    lock,
    note,
    recheck,
    revised,
    today,
    unready,
    update,
)
from .writing import Format, Part, fingerprint

router = APIRouter()
PLACES = {"x": "X", "linkedin": "LinkedIn", "other": "another site"}
PUBLICATION = f"""select p.id,p.draft_id,case when d.id is null then
      'Post on '||case p.platform when 'x' then 'X' when 'linkedin' then 'LinkedIn' else 'another site' end else t.title end title,
    p.platform,p.post_id,p.url,p.published_on,p.text_changed,p.approved_sha256,d.format,i.topic,p.created_at,p.is_demo
    from content.publications p left join content.drafts d on d.id=p.draft_id left join content.ideas i on i.id=d.idea_id
    left join lateral (select {TITLE}) t on true"""
From = Annotated[Day | None, Query(alias="from")]
To = Annotated[Day | None, Query(alias="to")]
SNAPSHOT = "publication_id,measured_on," + ",".join(metrics.MEASURES) + ",source"


@router.get("/publications", response_model=ListPage[Publication])
async def publications(db: DB, page: Page):
    return await page.query(
        db, PUBLICATION + " order by p.published_on desc,p.created_at desc,p.id"
    )


async def get_publication(db, id: UUID) -> dict[str, Any]:
    return await one(db, PUBLICATION + " where p.id=:i", i=id)


@router.post("/publications", response_model=Publication)
async def record(body: PublicationInput, db: DB):
    """The owner says that they posted it. The same post is never recorded twice."""
    await exclusive(db)
    post = parse(body.platform, body.url)
    if not isinstance(post, Post):
        raise HTTPException(422, {"code": "url_not_recognised", "message": post})
    if body.published_on > await today(db):
        raise HTTPException(422, "The day of publication is in the future")
    same = await first(
        db,
        "select id from content.publications where platform=:p and post_key=:k",
        p=post.platform,
        k=post.key,
    )
    if same:
        return await get_publication(db, same["id"])
    approved = None
    if body.draft_id:
        await one(db, "select id from content.drafts where id=:i", i=body.draft_id)
        await recheck(db, body.draft_id)
        d = await lock(db, "drafts", body.draft_id)
        if d["status"] not in ("ready", "published"):
            conflict("Only an approved draft can be recorded as published", "not_ready")
        approved = d["ready_sha256"]
        if d["status"] == "ready":
            await update(db, "drafts", d["id"], {"status": "published"})
            await execute(
                db,
                "update content.ideas set status='used',version=version+1 where id=:i and status<>'used'",
                i=d["idea_id"],
            )
            await execute(
                db,
                "update content.proposals set status='stale' where draft_id=:i and status in ('generating','open')",
                i=d["id"],
            )
    id = await insert(
        db,
        "publications",
        {
            "draft_id": body.draft_id,
            "platform": post.platform,
            "post_key": post.key,
            "post_id": post.post_id,
            "url": body.url,
            "published_on": body.published_on,
            "text_changed": body.text_changed,
            "approved_sha256": approved,
        },
    )
    await note(
        db,
        "recorded",
        "publication",
        id,
        f"Owner recorded a post on {PLACES[post.platform]}",
    )
    return await get_publication(db, id)


@router.delete("/publications/{id}", status_code=204)
async def delete_publication(id: UUID, db: DB):
    """Removes a wrong record and its measurements. The post itself is not touched."""
    await exclusive(db)
    p = await one(
        db,
        "delete from content.publications where id=:i returning draft_id,platform,approved_sha256",
        i=id,
    )
    if p["draft_id"]:
        await _take_back(db, p["draft_id"], p["approved_sha256"])
    await note(
        db,
        "deleted",
        "publication",
        id,
        f"Owner deleted a wrong record of a post on {PLACES[p['platform']]}",
    )


async def _take_back(db, draft_id: UUID, approved: str) -> None:
    """The draft is ready again only if everything that was approved still holds."""
    if await first(
        db, "select id from content.publications where draft_id=:i limit 1", i=draft_id
    ):
        return
    await update(db, "drafts", draft_id, {"status": "ready"})
    d = await get_draft(db, draft_id)
    parts = [Part(b["text"], b["alt_text"]) for b in d["blocks"]]
    if fingerprint(d["format"], parts) != approved:
        await unready(db, draft_id)
    await recheck(db, draft_id)
    await execute(
        db,
        """update content.ideas i set status='drafting',version=version+1 where id=:i and status='used'
    and not exists(select 1 from content.drafts d where d.idea_id=i.id and d.status='published')""",
        i=d["idea_id"],
    )


# Calendar

SLOT = f"""select s.id,s.version,s.day "date",s.draft_id,s.idea_id,coalesce(t.title,j.title) title,
    case when d.id is not null then case when d.status in ('ready','published') then d.status else 'editing' end
      when j.id is not null then 'idea' else 'note' end state,s.note
    from content.editorial_slots s left join content.drafts d on d.id=s.draft_id left join content.ideas i on i.id=d.idea_id
    left join content.ideas j on j.id=s.idea_id left join lateral (select {TITLE} where d.id is not null) t on true"""


def _span(start: date | None, end: date | None) -> None:
    if start and end and end < start:
        raise HTTPException(422, "The end is before the start")


@router.get("/calendar", response_model=EditorialCalendar)
async def calendar(
    db: DB,
    start: From = None,
    end: To = None,
):
    """Without dates: this week and the five after it."""
    day = await today(db)
    start = start or (
        day - timedelta(days=day.weekday()) if not end else end - timedelta(days=41)
    )
    end = end or start + timedelta(days=41)
    _span(start, end)
    if (end - start).days > 400:
        raise HTTPException(422, "Ask for at most 400 days")
    wanted = (await load_voice(db))["posts_per_week"]
    # Whole weeks are counted, also where the period cuts one.
    weeks = await rows(
        db,
        """select date_trunc('week',day)::date week_of,count(*)::int n from content.editorial_slots
    where day between date_trunc('week',cast(:a as date))::date and date_trunc('week',cast(:b as date))::date+6
    group by 1 having count(*)>cast(:most as int) order by 1""",
        a=start,
        b=end,
        most=wanted,
    )
    return {
        "slots": await rows(
            db,
            SLOT + " where s.day between :a and :b order by s.day,s.created_at,s.id",
            a=start,
            b=end,
        ),
        "publications": await rows(
            db,
            PUBLICATION
            + " where p.published_on between :a and :b order by p.published_on,p.created_at,p.id",
            a=start,
            b=end,
        ),
        "warnings": [
            {
                "week_of": w["week_of"],
                "text": f"{w['n']} planned, and you wanted at most {wanted} a week",
            }
            for w in weeks
        ],
        "posts_per_week": wanted,
        "note": "This is a plan. ATLAS posts nothing.",
    }


async def _slot_refs(db, data: dict[str, Any]) -> None:
    for name, table in (("draft_id", "drafts"), ("idea_id", "ideas")):
        if data[name]:
            await one(db, f"select id from content.{table} where id=:i", i=data[name])


def _stored(data: dict[str, Any]) -> dict[str, Any]:
    return {("day" if k == "date" else k): v for k, v in data.items()}


@router.post("/slots", response_model=EditorialSlot)
async def add_slot(body: SlotFields, db: DB):
    data = body.model_dump()
    await _slot_refs(db, data)
    id = await insert(db, "editorial_slots", _stored(data))
    await note(db, "created", "slot", id, f"Calendar entry for {body.date} added")
    return await one(db, SLOT + " where s.id=:i", i=id)


@router.patch("/slots/{id}", response_model=EditorialSlot)
async def edit_slot(id: UUID, body: SlotPatch, db: DB):
    old = await lock(db, "editorial_slots", id, body.version)
    data = revised(SlotFields, old | {"date": old["day"]}, body)
    await _slot_refs(db, data)
    await update(db, "editorial_slots", id, _stored(data))
    await note(db, "updated", "slot", id, f"Calendar entry for {data['date']} updated")
    return await one(db, SLOT + " where s.id=:i", i=id)


@router.delete("/slots/{id}", status_code=204)
async def delete_slot(id: UUID, db: DB):
    await one(db, "delete from content.editorial_slots where id=:i returning id", i=id)
    await note(db, "deleted", "slot", id, "Calendar entry deleted")


# Measurements


@router.post("/metrics/parse", response_model=ParsedMetrics)
async def parse_metrics(body: MetricFile, db: DB):
    """Reads a file and saves nothing."""
    posts = [
        metrics.Published(
            str(p["id"]),
            Post(p["platform"], p["post_key"], p["post_id"]),
            p["published_on"],
        )
        for p in await rows(
            db,
            "select id,platform,post_key,post_id,published_on from content.publications",
        )
    ]
    try:
        return vars(metrics.parse_csv(body.csv, posts, await today(db)))
    except ValueError as exc:
        raise HTTPException(422, {"code": "unreadable_file", "message": str(exc)})


@router.post("/metrics", response_model=SavedMetrics)
async def save_metrics(body: MetricRows, db: DB):
    """All rows or none. A saved measurement is never overwritten."""
    await exclusive(db)
    keys = [(r.publication_id, r.measured_on) for r in body.rows]
    if len(set(keys)) != len(keys):
        raise HTTPException(422, "Two rows have the same post and date")
    ids = list({r.publication_id for r in body.rows})
    known = {
        p["id"]: p["published_on"]
        for p in await rows(
            db,
            "select id,published_on from content.publications where id=any(:ids)",
            ids=ids,
        )
    }
    day = await today(db)
    for id, on in keys:
        if id not in known:
            raise HTTPException(404, "Record not found")
        if not known[id] <= on <= day:
            raise HTTPException(
                422, "A measuring date is before the post or in the future"
            )
    saved = [
        r
        for r in await rows(
            db,
            f"select id,{SNAPSHOT} from content.metric_snapshots where publication_id=any(:ids) order by publication_id,measured_on",
            ids=ids,
        )
        if (r["publication_id"], r["measured_on"]) in keys
    ]
    if saved:
        items = [SavedSnapshot(**r).model_dump(mode="json") for r in saved]
        raise HTTPException(
            409,
            {
                "code": "duplicate",
                "message": "These days are already measured. Nothing was saved",
                "details": {"items": items},
            },
        )
    names = ["id", *SNAPSHOT.split(",")]
    saving = [SavedSnapshot(id=uuid4(), **r.model_dump()) for r in body.rows]
    await db.execute(
        text(
            f"insert into content.metric_snapshots({','.join(names)}) values({','.join(':' + n for n in names)})"
        ),
        [i.model_dump() for i in saving],
    )
    await note(
        db,
        "imported",
        "metrics",
        ids[0],
        f"{metrics.many(len(body.rows), 'measurement')} saved",
    )
    return {"items": saving}


@router.get("/publications/{id}/metrics", response_model=ListPage[SavedSnapshot])
async def measurements(id: UUID, db: DB, page: Page):
    """Every measurement of one post, the newest first. Analytics uses the newest."""
    await get_publication(db, id)
    return await page.query(
        db,
        f"select id,{SNAPSHOT} from content.metric_snapshots where publication_id=:i order by measured_on desc,id",
        i=id,
    )


@router.delete("/metrics/{id}", status_code=204)
async def delete_measurement(id: UUID, db: DB):
    """An earlier measurement counts again. Without one the numbers are unknown."""
    await exclusive(db)
    await one(db, "delete from content.metric_snapshots where id=:i returning id", i=id)
    await note(db, "deleted", "metrics", id, "Owner deleted a wrong measurement")


@router.get("/analytics", response_model=ContentAnalytics)
async def analytics(
    db: DB,
    start: From = None,
    end: To = None,
    format: Format | None = None,
):
    _span(start, end)
    found = await rows(
        db,
        PUBLICATION
        + """ where not p.is_demo and p.published_on between coalesce(cast(:a as date),'-infinity') and coalesce(cast(:b as date),'infinity')
    and (cast(:f as text) is null or d.format=:f) order by p.published_on,p.created_at,p.id""",
        a=start,
        b=end,
        f=format,
    )
    latest: dict[Any, dict[str, Any]] = {
        s["publication_id"]: s
        for s in await rows(
            db,
            f"select distinct on (publication_id) id,{SNAPSHOT} from content.metric_snapshots where publication_id=any(:ids) order by publication_id,measured_on desc",
            ids=[p["id"] for p in found],
        )
    }
    posts, measured = [], []
    for p in found:
        last = latest.get(p["id"])
        rate = metrics.engagement(last)
        posts.append({"publication": p, "latest": last, "engagement": vars(rate)})
        measured.append(
            metrics.Measured(
                p["format"],
                p["topic"],
                p["platform"],
                p["published_on"],
                last["measured_on"] if last else None,
                rate.value,
            )
        )
    groups = metrics.groups(measured)
    allowed, reason = metrics.comparison(groups)
    return {
        "posts": posts,
        "groups": [vars(g) for g in groups],
        "comparison": {"allowed": allowed, "reason": reason},
        "notes": metrics.notes(measured),
    }


# Experiments

EXPERIMENT = ",".join(ContentExperiment.model_fields)


@router.get("/experiments", response_model=ListPage[ContentExperiment])
async def experiments(db: DB, page: Page):
    return await page.query(
        db, f"select {EXPERIMENT} from content.experiments order by created_at desc,id"
    )


async def _experiment(db, id):
    return await one(
        db, f"select {EXPERIMENT} from content.experiments where id=:i", i=id
    )


@router.post("/experiments", response_model=ContentExperiment)
async def add_experiment(body: ExperimentInput, db: DB):
    id = await insert(db, "experiments", body.model_dump())
    await note(db, "created", "experiment", id, "Content experiment saved")
    return await _experiment(db, id)


@router.patch("/experiments/{id}", response_model=ContentExperiment)
async def edit_experiment(id: UUID, body: ExperimentPatch, db: DB):
    old = await lock(db, "experiments", id, body.version)
    await update(db, "experiments", id, revised(ExperimentInput, old, body))
    await note(db, "updated", "experiment", id, "Content experiment updated")
    return await _experiment(db, id)
