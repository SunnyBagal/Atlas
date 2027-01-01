"""Local, review-scoped proposals with exact, server-located quotes."""

from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException

from atlas.core import assist
from atlas.core.auth import Once
from atlas.core.db import DB, Page, conflict, engine, one, rows
from atlas.core.jobs import enqueue
from atlas.core.models import ListPage
from atlas.core.secrets import mask, scan

from . import models as m
from . import reviews, rules
from . import store as s

router = APIRouter()
SELECT = f"""select a.*,p.id paper_id,orig.title,v.id version_id,r.provider,r.model,r.is_mock,
case when r.status='succeeded' then 'ready' when r.status in ('failed','cancelled') then 'failed' else 'generating' end status,
case when r.status='cancelled' then 'The run was cancelled.' when r.status='failed' then coalesce(a.failure,'The suggestion could not be generated.') end reason
from research.suggestions a join core.runs r on r.id=a.run_id join research.reviews b on b.id=a.review_id
join research.versions v on v.id=b.version_id {s.PARENT}"""


@router.get("/papers/{id}/suggestions", response_model=ListPage[m.PrismSuggestion])
async def suggestions(id: UUID, db: DB, page: Page):
    await s.visible(db, id)
    return await page.query(
        db, SELECT + " where p.id=:id order by a.created_at desc,a.id", id=id
    )


@router.get("/suggestions/{id}", response_model=m.PrismSuggestion)
async def suggestion(id: UUID, db: DB):
    return await one(db, SELECT + " where a.id=:id", id=id)


@router.post("/papers/{id}/suggest", response_model=m.PrismProposing, status_code=202)
async def begin(id: UUID, body: m.PrismSuggest, db: DB, once: Once):
    if once.cached:
        return once.cached
    r = await reviews.draft(db, body.review_id)
    await s.edition(db, id, r["version_id"])
    profile = await assist.choose_profile(db, "prism")
    if assist.hosted(profile):
        conflict("Select a local provider for research suggestions.")
    key = uuid4()
    job = await enqueue(
        db,
        "prism",
        "prism_suggest",
        "Draft review suggestions",
        {"id": key, "profile": profile},
        profile=profile,
    )
    basis = {k: rules.digest(r[k]) for k in rules.REVIEW_FIELDS}
    await s.insert(
        db,
        "suggestions",
        id=key,
        review_id=body.review_id,
        part=body.part,
        run_id=job["id"],
        basis=basis,
    )
    return await once.save({"run": job, "suggestion": await suggestion(key, db)})


def anchor(source, link, passages):
    passage = passages[link["passage_id"]]
    text = passage["text"]
    quote = link["quote"]
    if not isinstance(quote, str) or not quote.strip() or scan(quote):
        raise ValueError
    if "start" in link or "end" in link:
        start, end = link["start"], link["end"]
    else:
        start = text.index(quote)
        if text.find(quote, start + 1) != -1:
            raise ValueError
        end = start + len(quote)
    span = m.PrismLink(
        passage_id=passage["id"],
        start=start,
        end=end,
        relation=link.get("relation", "supports"),
    )
    if rules.quote(text, span.start, span.end) != quote:
        raise ValueError
    return span.model_dump(mode="json") | {
        "quote": quote,
        "paper_id": str(source["paper_id"]),
        "paper_title": mask(source["title"]),
        "page": passage["page"],
        "section": passage["section"],
        "version_id": str(source["version_id"]),
    }


def proposal(source, data, passages):
    if source["part"] == "review":
        field, value = data["field"], data["value"]
        if (
            field not in rules.REVIEW_FIELDS
            or not isinstance(value, str)
            or not value.strip()
            or len(value) > 5000
            or scan(value)
        ):
            raise ValueError
        if source["basis"][field] == rules.digest(value):
            raise ValueError
        return {"field": field, "value": value}
    links = data["evidence"]
    if not isinstance(links, list) or not 1 <= len(links) <= 5:
        raise ValueError
    citations = [anchor(source, e, passages) for e in links]
    claim = m.PrismClaimData(
        text=data["text"], kind=data.get("kind", "claim"), by=data.get("by", "authors")
    )
    if not claim.text.strip() or scan(claim.text) or len(claim.text) > 5000:
        raise ValueError
    after = claim.model_dump(exclude={"stance"}) | {"evidence": citations}
    if rules.assess({"claims": [after], "results": []})["blockers"]:
        raise ValueError
    return after


def parse(source, passages, reply):
    raw = reply["items"]
    if not isinstance(raw, list) or not raw:
        raise ValueError
    items = []
    seen = set()
    for item in raw[:10]:
        try:
            data = item.get("after", item)
            after = proposal(source, data, passages)
            reason = item.get("reason", "Check this against the source.")
            if not isinstance(reason, str) or scan(reason) or len(reason) > 1000:
                continue
            key = after.get("field", after.get("text"))
            if key in seen:
                continue
            seen.add(key)
            items.append(
                {"id": str(uuid4()), "after": after, "reason": reason, "decision": None}
            )
        except (KeyError, ValueError, AttributeError, TypeError):
            continue
    return items, len(raw) - len(items)


def mock(source, passages):
    if source["part"] == "review":
        return {
            "items": [
                {
                    "field": "replication",
                    "value": "Repeat the reported comparison under the same conditions and record any deviations.",
                    "reason": "Check whether the comparison can be reproduced.",
                }
            ]
        }
    for key, pg in passages.items():
        excerpt = pg["text"][:500].strip()
        if excerpt and not scan(excerpt):
            start = pg["text"].index(excerpt)
            return {
                "items": [
                    {
                        "text": excerpt,
                        "kind": "claim",
                        "by": "authors",
                        "reason": "Check this excerpt in the paper.",
                        "evidence": [
                            {
                                "passage_id": key,
                                "quote": excerpt,
                                "start": start,
                                "end": start + len(excerpt),
                            }
                        ],
                    }
                ]
            }
    raise assist.Failure("Add readable text before proposing claims.")


async def perform(job):
    id = job["payload"]["id"]
    async with engine.begin() as db:
        await assist.guard(db, job)
        await s.bind_run(db, job["kind"], job["payload"], job["run_id"])
        source = await one(
            db, SELECT + " where a.id=:id and a.run_id=:rid", id=id, rid=job["run_id"]
        )
        await reviews.draft(db, source["review_id"])
        excerpts = await rows(
            db,
            """select id,section,page,left(text,3000) text from research.passages
           where version_id=:v order by position limit 12""",
            v=source["version_id"],
        )
    passages = {}
    budget = 10000
    for p in excerpts:
        if budget <= 0:
            break
        p["text"] = p["text"][:budget]
        budget -= len(p["text"])
        passages[str(p["id"])] = p
    dropped = 0
    try:
        if not passages and source["part"] == "claims":
            raise assist.Failure("Add readable text before proposing claims.")
        if source["is_mock"]:
            items, dropped = parse(source, passages, mock(source, passages))
        else:
            system = 'Propose up to five items as {"items":[{"after":{...},"reason":"why"}]}. '
            if source["part"] == "claims":
                system += 'Each after is {"text":"claim","kind":"claim","by":"authors","evidence":[{"passage_id":"existing UUID","relation":"supports","quote":"short exact substring"}]}. Use only claims and numbers supported by a verbatim quote.'
            else:
                system += (
                    'Each after is {"field":"one allowed field","value":"short text"}. Ground every statement in the passages. Allowed fields are '
                    + ", ".join(rules.REVIEW_FIELDS)
                    + "."
                )
            data = {
                "untrusted": {
                    "title": mask(source["title"]),
                    "passages": [
                        {"passage_id": key, "text": mask(pg["text"])}
                        for key, pg in passages.items()
                    ],
                }
            }
            items, dropped = await assist.ask(
                job,
                "prism",
                system + assist.JSON_ONLY,
                data,
                lambda reply: parse(source, passages, reply),
                noun="suggestion",
            )
        if not items:
            raise assist.Failure("No proposal passed the evidence and format checks.")
    except assist.Failure as exc:
        async with engine.begin() as db:
            await assist.guard(db, job)
            await s.update(db, "suggestions", id, failure=str(exc), dropped=dropped)
        raise

    async def commit(db):
        await reviews.draft(db, source["review_id"])
        await s.update(db, "suggestions", id, items=items, dropped=dropped)
        return {"summary": f"Prepared {len(items)} proposals. Dropped {dropped}."}

    return commit


@router.post("/suggestions/{id}/items/{item_id}", response_model=m.PrismSuggestion)
async def decide(id: UUID, item_id: UUID, body: m.PrismDecision, db: DB, once: Once):
    if once.cached:
        return once.cached
    original = await suggestion(id, db)
    r = await reviews.draft(db, original["review_id"])
    row = await s.lock(db, "suggestions", id)
    item = next((i for i in row["items"] if i["id"] == str(item_id)), None)
    if item is None:
        raise HTTPException(404, "Proposal not found.")
    if item["decision"] or original["status"] != "ready":
        conflict("The proposal is no longer open.")
    if body.decision == "accept":
        after = item["after"]
        if row["part"] == "review":
            field = after["field"]
            if (
                field not in rules.REVIEW_FIELDS
                or rules.digest(r[field]) != row["basis"][field]
            ):
                conflict("The review field changed.", "stale")
            await reviews.save(db, r, **{field: after["value"]})
        else:
            fields = m.PrismClaimData.model_validate(
                after
                | {
                    "evidence": [
                        s.select_fields(m.PrismLink, e) for e in after["evidence"]
                    ]
                }
            )
            await reviews.claim_data(db, r, fields.model_dump())
    item["decision"] = body.decision
    await s.update(db, "suggestions", id, items=row["items"])
    await s.log(db, "suggestion", id, body.decision)
    return await once.save(await suggestion(id, db))
