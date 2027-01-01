"""Catalog, provenance and private collections."""

from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, HTTPException

from atlas.core.auth import Once
from atlas.core.db import DB, Page, check, conflict, execute, first, one, rows
from atlas.core.models import ListPage

from . import arxiv, rules
from . import models as m
from . import store as s

router = APIRouter()
PAPERS = """select p.*,(select count(*) from research.reviews r join research.versions v on v.id=r.version_id
 join research.papers o on o.id=v.paper_id where coalesce(o.merged_into,o.id)=p.id) reviews
from research.papers p where p.merged_into is null"""


async def hydrate(db, items):
    versions = await s.editions(db, [p["id"] for p in items])
    for p in items:
        p["versions"] = versions[p["id"]]
        levels = {v["access"] for v in p["versions"]}
        p["access"] = next(
            k for k in ("full_text", "abstract_only", "metadata_only") if k in levels
        )
    return [s.select_fields(m.PrismPaper, p) for p in items]


@router.get("/papers", response_model=ListPage[m.PrismPaper])
async def papers(
    db: DB,
    page: Page,
    q: str = "",
    read: m.Read | None = None,
    collection_id: UUID | None = None,
    topic: str = "",
):
    sql = (
        PAPERS
        + """ and strpos(lower(concat_ws(' ',p.title,array_to_string(p.authors,' '),p.doi,p.arxiv_id,p.abstract)),lower(:q))>0
    and (cast(:read as text) is null or p.read=:read) and (:topic='' or :topic=any(p.topics))
    and (cast(:cid as uuid) is null or exists(select from research.collection_items i join research.papers a on a.id=i.paper_id where i.collection_id=:cid and coalesce(a.merged_into,a.id)=p.id))
    order by p.updated_at desc,p.id"""
    )
    result = await page.query(db, sql, q=q, read=read, cid=collection_id, topic=topic)
    result["items"] = await hydrate(db, result["items"])
    return result


@router.get("/papers/{id}", response_model=m.PrismPaper)
async def paper(id: UUID, db: DB):
    return (await hydrate(db, [await one(db, PAPERS + " and p.id=:id", id=id)]))[0]


def normalize(data):
    if data["doi"]:
        data["doi"] = arxiv.parse_doi(data["doi"])
        if not data["doi"]:
            s.invalid("Check the DOI.")
    data["arxiv_base"] = None
    if data["arxiv_id"]:
        parsed = arxiv.parse_arxiv_id(data["arxiv_id"])
        if not parsed:
            s.invalid("Check the arXiv identifier.")
        data["arxiv_base"] = parsed.id
        data["arxiv_id"] = parsed.id + (f"v{parsed.version}" if parsed.version else "")
    return data


async def duplicate(db, data, allow=False, exclude=None):
    matched = await first(
        db,
        """select coalesce(merged_into,id) id from research.papers
        where (doi=:doi or arxiv_base=:base) and id is distinct from cast(:skip as uuid)""",
        doi=data["doi"],
        base=data["arxiv_base"],
        skip=exclude,
    )
    if matched:
        return "duplicate", matched["id"]
    if not allow and data["authors"]:
        for p in await rows(
            db,
            "select coalesce(merged_into,id) id,title,authors from research.papers where id is distinct from cast(:skip as uuid)",
            skip=exclude,
        ):
            if rules.similar(p, data):
                return "similar", p["id"]
    return None


def refuse(match):
    if match:
        raise HTTPException(
            409,
            {
                "code": match[0],
                "message": "Check the existing library entry.",
                "details": {"id": str(match[1])},
            },
        )


async def metadata_version(db, p):
    v = await s.insert(
        db,
        "versions",
        paper_id=p["id"],
        published_on=p["published_on"],
        label=p["arxiv_id"] or ("Abstract" if p["abstract"] else "Metadata"),
    )
    text = p["abstract"]
    if text and text.strip():
        await s.insert(
            db,
            "passages",
            version_id=v["id"],
            position=1,
            text=text,
            section="Abstract",
            sha256=rules.digest(text),
            is_abstract=True,
        )


async def create(db, data):
    p = await s.insert(db, "papers", **data)
    await metadata_version(db, p)
    await s.log(db, "paper", p["id"], "created")
    return p["id"]


@router.post("/papers", response_model=m.PrismPaper)
async def add(body: m.PrismCreate, db: DB, once: Once):
    if once.cached:
        return once.cached
    data = normalize(body.model_dump(exclude={"allow_similar"}))
    await s.catalog(db)
    refuse(await duplicate(db, data, body.allow_similar))
    return await once.save(await paper(await create(db, data), db))


@router.patch("/papers/{id}", response_model=m.PrismPaper)
async def edit(id: UUID, body: m.PrismEdit, db: DB):
    await s.catalog(db)
    old = await s.visible(db, id, True)
    check(body.version, old["version"])
    data = normalize(s.edited(m.PrismMetadata, old, body))
    changed = any(old[k] != data[k] for k in ("title", "doi", "arxiv_id"))
    if changed or old["authors"] != data["authors"]:
        refuse(await duplicate(db, data, body.allow_similar, id))
    if changed:
        data["identifiers"] = "unverified"
    new = await s.update(db, "papers", id, version=body.version + 1, **data)
    if new["abstract"] != old["abstract"]:
        await metadata_version(db, new)
    await s.log(db, "paper", id)
    return await paper(id, db)


@router.delete("/papers/{id}", status_code=204)
async def delete(id: UUID, db: DB, background: BackgroundTasks):
    from .reading import discard_unused

    await s.catalog(db)
    await s.visible(db, id, True)
    counts = await one(
        db,
        """with versions as (select id from research.versions where paper_id=:id),
    rev as (select id,status from research.reviews where version_id in (select id from versions))
    select (select count(*) from rev where status='final') reviews,
    (select count(*) from research.shares where review_id in (select id from rev)) shares,
    (select count(*) from research.experiment_papers where paper_id=:id) experiments,
    (select count(*) from research.papers where merged_into=:id) merged,
    (select count(*) from research.evidence e join research.passages g on g.id=e.passage_id where g.version_id in (select id from versions)) citations""",
        id=id,
    )
    if any(counts.values()):
        raise HTTPException(
            409,
            {
                "code": "in_use",
                "message": "This paper is still in use.",
                "details": counts,
            },
        )
    files = await rows(
        db,
        "select sha256 from research.versions where paper_id=:id and sha256 is not null",
        id=id,
    )
    await s.remove(db, "papers", id, "paper")
    if files:
        background.add_task(discard_unused, [v["sha256"] for v in files])


@router.post("/papers/{id}/merge", response_model=m.PrismPaper)
async def merge(id: UUID, body: m.PrismMerge, db: DB, once: Once):
    if once.cached:
        return once.cached
    await s.catalog(db)
    p = await s.visible(db, id, True)
    other = await s.visible(db, body.other_id, True)
    if id == body.other_id or await first(
        db, "select id from research.papers where merged_into=:id", id=body.other_id
    ):
        conflict("Choose a different paper without merged versions.")
    await s.update(
        db, "papers", body.other_id, merged_into=id, version=other["version"] + 1
    )
    await s.update(db, "papers", id, version=p["version"] + 1)
    await s.log(db, "paper", id, "merged")
    return await once.save(await paper(id, db))


@router.post("/papers/{id}/unmerge", response_model=m.PrismPaper)
async def unmerge(id: UUID, body: m.PrismEditionId, db: DB, once: Once):
    if once.cached:
        return once.cached
    await s.catalog(db)
    p = await s.visible(db, id, True)
    other = await first(
        db,
        """update research.papers set merged_into=null,version=version+1
        where merged_into=:id and id=(select paper_id from research.versions where id=:v) returning id""",
        id=id,
        v=body.version_id,
    )
    if not other:
        conflict("Choose a merged version.", "not_merged")
    await s.update(db, "papers", id, version=p["version"] + 1)
    await s.log(db, "paper", id, "unmerged")
    return await once.save(await paper(id, db))


@router.put("/papers/{id}/triage", response_model=m.PrismTriage)
async def triage(id: UUID, body: m.PrismRate, db: DB):
    await s.catalog(db)
    await s.visible(db, id, True)
    if id in body.checked:
        s.invalid("Compare with another paper.")
    await s.paper_refs(db, body.checked)
    p = await paper(id, db)
    result = rules.rate(body, p["access"])
    await s.update(db, "papers", id, triage=result, version=p["version"] + 1)
    await s.log(db, "paper", id, "triaged")
    return result


@router.get("/topics", response_model=m.PrismTopics)
async def topics(db: DB):
    await execute(
        db,
        "insert into research.topics(watch,exclude) values('{}','{}') on conflict do nothing",
    )
    return await one(db, "select version,watch,exclude from research.topics")


@router.put("/topics", response_model=m.PrismTopics)
async def watch(body: m.PrismTopics, db: DB):
    await topics(db)
    old = await one(db, "select * from research.topics for update")
    check(body.version, old["version"])
    row = await s.update(
        db,
        "topics",
        old["id"],
        watch=body.watch,
        exclude=body.exclude,
        version=body.version + 1,
    )
    await s.log(db, "topics", row["id"])
    return s.select_fields(m.PrismTopics, row)


GROUPS = """select c.*,array(select distinct coalesce(p.merged_into,p.id) from research.collection_items i join research.papers p on p.id=i.paper_id where i.collection_id=c.id) paper_ids from research.collections c"""


@router.get("/collections", response_model=ListPage[m.PrismCollection])
async def groups(db: DB, page: Page):
    return await page.query(db, GROUPS + " order by c.name,c.id")


@router.post("/collections", response_model=m.PrismCollection)
async def group(body: m.PrismGroup, db: DB, once: Once):
    if once.cached:
        return once.cached
    row = await s.insert(db, "collections", name=body.name)
    await s.log(db, "collection", row["id"], "created")
    return await once.save(row | {"paper_ids": []})


@router.patch("/collections/{id}", response_model=m.PrismCollection)
async def rename(id: UUID, body: m.PrismGroupEdit, db: DB):
    await s.lock(db, "collections", id, body.version)
    await s.update(db, "collections", id, version=body.version + 1, name=body.name)
    await s.log(db, "collection", id)
    return await one(db, GROUPS + " where c.id=:id", id=id)


@router.put("/collections/{id}/papers", response_model=m.PrismCollection)
async def members(id: UUID, body: m.PrismMembers, db: DB):
    old = await s.lock(db, "collections", id)
    await s.link(db, "collection", id, body.paper_ids)
    await s.update(db, "collections", id, version=old["version"] + 1)
    await s.log(db, "collection", id)
    return await one(db, GROUPS + " where c.id=:id", id=id)


@router.delete("/collections/{id}", status_code=204)
async def drop(id: UUID, db: DB):
    await s.remove(db, "collections", id, "collection")
