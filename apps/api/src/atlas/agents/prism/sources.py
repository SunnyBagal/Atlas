"""Opt-in arXiv discovery, with a separate explicit import step."""

from dataclasses import asdict
from datetime import date
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException

from atlas.core import assist
from atlas.core.auth import Once
from atlas.core.db import DB, Page, conflict, engine, execute, now, one, rows
from atlas.core.jobs import enqueue
from atlas.core.models import ListPage
from atlas.core.secrets import mask, scan

from . import arxiv, library, rules
from . import models as m
from . import store as s

router = APIRouter()


async def source(db):
    await execute(
        db,
        "insert into research.sources(source) values ('arxiv') on conflict do nothing",
    )
    row = await one(db, "select * from research.sources where source='arxiv'")
    return row | {
        "id": "arxiv",
        "name": "arXiv",
        "sends": "Search words or an arXiv identifier and the result limit.",
    }


@router.get("/sources", response_model=ListPage[m.PrismSource])
async def sources(db: DB):
    return {"items": [await source(db)]}


@router.patch("/sources/{id}", response_model=m.PrismSource)
async def toggle(id: str, body: m.PrismToggle, db: DB):
    if id != "arxiv":
        raise HTTPException(404, "Unknown source.")
    await source(db)
    row = await one(
        db,
        "update research.sources set enabled=:value where source='arxiv' returning id",
        value=body.enabled,
    )
    await s.log(db, "source", row["id"], "enabled" if body.enabled else "disabled")
    return await source(db)


FRESH = "created_at>now()-interval '30 days'"
SEARCH = f"""select a.*,r.status from research.searches a join core.runs r on r.id=a.run_id where a.{FRESH}"""


async def purge(db):
    await execute(db, "delete from research.searches where not " + FRESH)


async def hydrate(db, items):
    prefs = await library.topics(db)
    identifiers = {}
    for p in await rows(
        db,
        "select coalesce(merged_into,id) id,arxiv_base,doi from research.papers where doi is not null or arxiv_base is not null",
    ):
        for k in ("arxiv_base", "doi"):
            if p[k]:
                identifiers[p[k]] = p["id"]
    for item in items:
        item["status"] = s.state(item["status"])
        item["reason"] = item["failure"] or (
            "Search did not finish." if item["status"] == "failed" else None
        )
        for c in item["candidates"]:
            c["watch"] = rules.matching(c, prefs["watch"])
            c["excluded_by"] = rules.matching(c, prefs["exclude"])
            c["paper_id"] = identifiers.get(c["arxiv_base"]) or identifiers.get(
                c["doi"]
            )
    return items


@router.get("/searches", response_model=ListPage[m.PrismSearch])
async def searches(db: DB, page: Page):
    await purge(db)
    items = await rows(db, SEARCH + " order by a.created_at desc limit 20")
    return page.page(await hydrate(db, items))


@router.get("/searches/{id}", response_model=m.PrismSearch)
async def search(id: UUID, db: DB):
    return (await hydrate(db, [await one(db, SEARCH + " and a.id=:id", id=id)]))[0]


@router.post("/search", response_model=m.PrismSearching, status_code=202)
async def begin(body: m.PrismQuery, db: DB, once: Once):
    if once.cached:
        return once.cached
    if not (await source(db))["enabled"]:
        conflict("Enable arXiv to search.", "disabled")
    if scan(body.query) or "@" in body.query or len(body.query) > 500:
        s.invalid("Use a short query without contact details or secrets.")
    try:
        arxiv.build_query(body.query, body.max)
    except arxiv.SourceError as exc:
        s.invalid(exc.reason)
    await purge(db)
    id = uuid4()
    run = await enqueue(
        db, "prism", "paper_search", "Search arXiv", {"search_id": id}, timeout=130
    )
    await s.insert(
        db,
        "searches",
        id=id,
        source="arxiv",
        query=body.query,
        maximum=body.max,
        run_id=run["id"],
    )
    return await once.save({"run": run, "search": await search(id, db)})


def candidate(item):
    data = asdict(item)
    data.update(
        id=uuid4(),
        arxiv_base=item.arxiv_id,
        arxiv_id=item.arxiv_id + (f"v{item.version}" if item.version else ""),
    )
    for k in ("title", "venue", "abstract"):
        if data[k]:
            data[k] = mask(data[k])
    data["authors"] = [mask(a) for a in item.authors]
    return data


async def perform(job):
    id = job["payload"]["search_id"]
    async with engine.begin() as db:
        await assist.guard(db, job)
        await s.bind_run(db, job["kind"], job["payload"], job["run_id"])
        item = await one(
            db, SEARCH + " and a.id=:id and a.run_id=:run", id=id, run=job["run_id"]
        )
        enabled = (await source(db))["enabled"]
    try:
        if not enabled:
            raise assist.Failure("The source was disabled before this search.")
        data = await arxiv.fetch(arxiv.build_query(item["query"], item["maximum"]))
        items = [candidate(i) for i in arxiv.parse_feed(data)[: item["maximum"]]]
        total = arxiv.parse_total(data)
    except (arxiv.SourceError, assist.Failure) as exc:
        reason = exc.reason if isinstance(exc, arxiv.SourceError) else str(exc)
        async with engine.begin() as db:
            await assist.guard(db, job)
            await s.update(db, "searches", id, failure=reason)
            await execute(
                db,
                "update research.sources set last_error=:reason where source='arxiv'",
                reason=reason,
            )
        raise assist.Failure(reason) from None

    async def commit(db):
        at = now()
        await s.update(
            db, "searches", id, candidates=items, total=total, searched_at=at
        )
        await execute(
            db,
            "update research.sources set last_success_at=:at,last_error=null where source='arxiv'",
            at=at,
        )
        return {"summary": f"Found {len(items)} candidates."}

    return commit


@router.post("/papers/from-search", response_model=m.PrismImported)
async def import_selected(body: m.PrismSelection, db: DB, once: Once):
    if once.cached:
        return once.cached
    await s.catalog(db)
    item = await one(
        db,
        SEARCH + " and a.id=:id and r.status='succeeded' for update of a",
        id=body.search_id,
    )
    choices = {UUID(c["id"]): c for c in item["candidates"]}
    added = []
    skipped = []
    for cid in dict.fromkeys(body.candidate_ids):
        c = choices.get(cid)
        if not c:
            s.invalid("Choose a result from this search.")
        data = m.PrismMetadata.model_validate(
            {k: c[k] for k in m.PrismMetadata.model_fields if k in c}
            | {"kind": "preprint", "authors": c["authors"][:200]}
        ).model_dump()
        data["arxiv_base"] = c["arxiv_base"]
        # Selecting a source record is an explicit import. Only shared identifiers
        # justify returning another paper as the same record.
        match = await library.duplicate(db, data, allow=True)
        if match:
            skipped.append({"candidate_id": cid, "paper_id": match[1]})
            continue
        data.update(
            source="arxiv",
            identifiers="verified"
            if data["title"] == c["title"] and "[removed]" not in data["title"]
            else "unverified",
            updated_on=date.fromisoformat(c["updated_on"]) if c["updated_on"] else None,
            retrieved_at=item["searched_at"],
        )
        added.append(await library.create(db, data))
    papers = await rows(
        db,
        library.PAPERS
        + " and p.id=any(cast(:ids as uuid[])) order by array_position(cast(:ids as uuid[]),p.id)",
        ids=added,
    )
    return await once.save(
        {"added": await library.hydrate(db, papers), "skipped": skipped}
    )
