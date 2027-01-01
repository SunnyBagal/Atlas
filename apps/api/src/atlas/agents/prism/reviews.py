"""Reviews and evidence anchored to immutable passage ranges."""

from uuid import UUID

from fastapi import APIRouter, HTTPException
from sqlalchemy import text

from atlas.core.auth import Once
from atlas.core.db import DB, Page, check, conflict, execute, one, rows
from atlas.core.models import ListPage

from . import models as m
from . import rules
from . import store as s

router = APIRouter()
READ = f"""select r.*,p.id paper_id,orig.title,orig.year,{s.ACCESS} access
from research.reviews r join research.versions v on v.id=r.version_id {s.PARENT}"""


async def hydrate(db, items):
    by_id = {r["id"]: r for r in items}
    for r in items:
        r["paper"] = {"id": r["paper_id"], "title": r["title"], "year": r["year"]}
        if r["status"] == "draft":
            r["basis"] = rules.BASIS[r["access"]]
        r.update(claims=[], results=[])
    ids = list(by_id)
    claims = {}
    results = {}
    for c in await rows(
        db,
        """select *,by_author as "by" from research.claims where review_id=any(cast(:ids as uuid[])) order by created_at,id""",
        ids=ids,
    ):
        claims[c["id"]] = c
        c["evidence"] = []
        by_id[c["review_id"]]["claims"].append(c)
    for t in await rows(
        db,
        "select * from research.results where review_id=any(cast(:ids as uuid[])) order by position",
        ids=ids,
    ):
        item = s.select_fields(m.PrismMeasurement, t) | {"evidence": None}
        results[t["id"]] = item
        by_id[t["review_id"]]["results"].append(item)
    for e in await rows(
        db,
        f"""select e.claim_id,e.result_id,e.relation,{s.QUOTE} from research.evidence e {s.ANCHOR}
        where e.claim_id=any(cast(:cs as uuid[])) or e.result_id=any(cast(:rs as uuid[]))
        order by e.created_at,e.start_pos,e.id""",
        cs=list(claims),
        rs=list(results),
    ):
        if e["claim_id"]:
            claims[e["claim_id"]]["evidence"].append(e)
        else:
            results[e["result_id"]]["evidence"] = e
    return [rules.assess(r) for r in items]


@router.get("/reviews", response_model=ListPage[m.PrismReview])
async def reviews(
    db: DB,
    page: Page,
    paper_id: UUID | None = None,
    status: m.ReviewState | None = None,
):
    result = await page.query(
        db,
        READ
        + """ where (cast(:p as uuid) is null or p.id=:p)
        and (cast(:st as text) is null or r.status=:st) order by r.updated_at desc,r.id""",
        p=paper_id,
        st=status,
    )
    result["items"] = await hydrate(db, result["items"])
    return result


@router.get("/reviews/{id}", response_model=m.PrismReview)
async def review(id: UUID, db: DB):
    return (await hydrate(db, [await one(db, READ + " where r.id=:id", id=id)]))[0]


@router.post("/papers/{id}/reviews", response_model=m.PrismReview)
async def start(id: UUID, body: m.PrismNewReview, db: DB, once: Once):
    if once.cached:
        return once.cached
    v = await s.edition(db, id, body.version_id)
    r = await s.insert(
        db, "reviews", version_id=v["id"], basis=rules.BASIS[v["access"]]
    )
    await s.log(db, "paper_review", r["id"], "created")
    return await once.save(await review(r["id"], db))


async def draft(db, id, version=None):
    r = await s.lock(db, "reviews", id)
    if r["status"] == "final":
        conflict("Reopen the review before editing it.", "final")
    if version is not None:
        check(version, r["version"])
    return r


async def save(db, r, **fields):
    await s.update(db, "reviews", r["id"], version=r["version"] + 1, **fields)
    await s.log(db, "paper_review", r["id"], fields.get("status", "updated"))
    return await review(r["id"], db)


async def evidence(db, kind, pairs):
    if not pairs:
        return
    await s.spans(db, [e for _, e in pairs])
    await db.execute(
        text(f"""insert into research.evidence({kind}_id,passage_id,start_pos,end_pos,relation)
        values(:id,:passage_id,:start,:end,:relation)"""),
        [{"id": k, **link.model_dump()} for k, link in pairs],
    )


@router.patch("/reviews/{id}", response_model=m.PrismReview)
async def edit(id: UUID, body: m.PrismReviewEdit, db: DB):
    r = await draft(db, id, body.version)
    if "results" in body.model_fields_set:
        ids = [t.id for t in body.results]
        if len(ids) != len(set(ids)) or await rows(
            db,
            "select id from research.results where review_id<>:id and id=any(cast(:ids as uuid[]))",
            id=id,
            ids=ids,
        ):
            s.invalid("Choose distinct result identifiers for this review.")
        await execute(db, "delete from research.results where review_id=:id", id=id)
        if body.results:
            await db.execute(
                text("""insert into research.results(review_id,position,id,metric,value,unit,dataset,split,n,baseline)
            values(:rid,:pos,:id,:metric,:value,:unit,:dataset,:split,:n,:baseline)"""),
                [
                    {"rid": id, "pos": i, **t.model_dump(exclude={"evidence"})}
                    for i, t in enumerate(body.results)
                ],
            )
            await evidence(
                db, "result", [(t.id, t.evidence) for t in body.results if t.evidence]
            )
    return await save(
        db, r, **body.model_dump(exclude_unset=True, exclude={"version", "results"})
    )


@router.post("/reviews/{id}/final", response_model=m.PrismReview)
async def finalize(id: UUID, body: m.PrismVersion, db: DB, once: Once):
    if once.cached:
        return once.cached
    r = await draft(db, id, body.version)
    item = await review(id, db)
    if item["blockers"]:
        raise HTTPException(
            409,
            {
                "code": "blocked",
                "message": "Resolve the review blockers.",
                "details": {"blockers": item["blockers"]},
            },
        )
    return await once.save(await save(db, r, status="final", basis=item["basis"]))


@router.post("/reviews/{id}/reopen", response_model=m.PrismReview)
async def reopen(id: UUID, body: m.PrismVersion, db: DB, once: Once):
    if once.cached:
        return once.cached
    r = await s.lock(db, "reviews", id, body.version)
    if r["status"] != "final":
        conflict()
    return await once.save(await save(db, r, status="draft"))


async def claim_data(db, r, fields, key=None):
    links = fields.pop("evidence", None)
    if "by" in fields:
        fields["by_author"] = fields.pop("by")
    if "text" in fields and not fields["text"].strip():
        s.invalid("Enter a claim.")
    if key is None:
        key = (await s.insert(db, "claims", review_id=r["id"], **fields))["id"]
    elif fields:
        await s.update(db, "claims", key, **fields)
    if links is not None:
        await execute(db, "delete from research.evidence where claim_id=:id", id=key)
        await evidence(
            db, "claim", [(key, m.PrismLink.model_validate(e)) for e in links]
        )
    return await save(db, r)


@router.post("/claims", response_model=m.PrismReview)
async def claim(body: m.PrismClaimCreate, db: DB, once: Once):
    if once.cached:
        return once.cached
    r = await draft(db, body.review_id, body.version)
    return await once.save(
        await claim_data(db, r, body.model_dump(exclude={"version", "review_id"}))
    )


async def owner(db, id, version):
    c = await one(db, "select review_id from research.claims where id=:id", id=id)
    return await draft(db, c["review_id"], version)


@router.patch("/claims/{id}", response_model=m.PrismReview)
async def change(id: UUID, body: m.PrismClaimEdit, db: DB):
    r = await owner(db, id, body.version)
    return await claim_data(
        db, r, body.model_dump(exclude_none=True, exclude={"version"}), id
    )


@router.delete("/claims/{id}", response_model=m.PrismReview)
async def drop(id: UUID, version: int, db: DB):
    r = await owner(db, id, version)
    await execute(db, "delete from research.claims where id=:id", id=id)
    return await save(db, r)


@router.get("/compare", response_model=m.PrismComparison)
async def compare(review_ids: str, db: DB):
    try:
        ids = [UUID(i.strip()) for i in review_ids.split(",")]
    except ValueError:
        s.invalid("Choose valid review identifiers.")
    if not 2 <= len(ids) <= 6 or len(set(ids)) != len(ids):
        s.invalid("Choose two to six distinct reviews.")
    found = await rows(
        db,
        READ
        + " where r.id=any(cast(:ids as uuid[])) order by array_position(cast(:ids as uuid[]),r.id)",
        ids=ids,
    )
    if len(found) != len(ids):
        raise HTTPException(404, "Review not found.")
    return rules.comparison(await hydrate(db, found))
