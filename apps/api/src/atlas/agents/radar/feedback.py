"""Evidence, feedback, where records come from, and groups of them."""

from collections import Counter
from uuid import UUID, uuid4

from fastapi import APIRouter

from atlas.core.db import DB, Page, check, conflict, execute, first, one, rows
from atlas.core.models import ListPage
from atlas.core.records import read_artifact

from . import models as m
from . import origins as o
from . import parse, people, rules
from . import store as s

router = APIRouter()

# Evidence

EVIDENCE = "select e.*,d.is_demo from intel.evidence e join intel.decisions d on d.id=e.decision_id"


@router.get("/evidence", response_model=ListPage[m.IntelEvidence])
async def evidence(decision_id: UUID, db: DB, page: Page):
    return await page.query(
        db,
        EVIDENCE
        + " where e.decision_id=:d order by e.observed_on desc,e.created_at desc,e.id",
        d=decision_id,
    )


async def products(db, decision_id: UUID) -> list[str]:
    """Names that are compared. They are never taken for people."""
    return [
        r["name"]
        for r in await rows(
            db,
            "select name from intel.alternative_names where decision_id=:d",
            d=decision_id,
        )
    ]


@router.post("/evidence", response_model=m.IntelEvidence)
async def add_evidence(body: m.IntelEvidenceInput, db: DB):
    decision = await s.own(db, body.decision_id)
    if body.observed_on > await s.today(db):
        s.refuse(422, "validation_error", "The day is in the future")
    agent = None
    if body.artifact_id:
        # Only what the owner approved for RADAR, or RADAR's own.
        _, item = await read_artifact(db, body.artifact_id, "radar")
        agent = item["agent"]
    if body.handoff_id and not await first(
        db,
        """select h.id from core.handoffs h join core.handoff_artifacts x on x.handoff_id=h.id
    where h.id=:h and h.recipient='radar' and h.status='accepted' and x.artifact_id=:a""",
        h=body.handoff_id,
        a=body.artifact_id,
    ):
        s.refuse(422, "validation_error", "This handoff does not hold the artifact")
    await s.lock_hypothesis(db, decision)
    key, keep = await s.secret(db), await products(db, decision["id"])
    data: s.Row = body.model_dump() | {"from_agent": agent}
    for name in ("title", "excerpt"):
        data[name] = people.without_people(key, data[name], keep=keep)[0][:600]
    data["title"] = data["title"][:300]
    if body.url:
        found = people.address(key, body.url)
        if not found:
            s.refuse(422, "validation_error", "The address is not valid")
        data["url"] = found[0]
    e = await s.insert(db, "evidence", data)
    await s.log(db, "created", "evidence", e["id"])
    return await one(db, EVIDENCE + " where e.id=:i", i=e["id"])


@router.delete("/evidence/{id}", status_code=204)
async def delete_evidence(id: UUID, db: DB):
    decision, _ = await s.owned(db, "evidence", id)
    await execute(db, "delete from intel.evidence where id=:i", i=id)
    await s.remember(db, decision["id"], "corrected", "A piece of evidence was deleted")
    await s.log(db, "deleted", "evidence", id)


# Feedback

FEEDBACK = "select f.*,x.cluster_id from intel.feedback_items f left join intel.memberships x on x.item_id=f.id"


def item_out(i: s.Row, day) -> s.Row:
    return i | {"stale": rules.too_old(i["posted_on"], day, rules.STALE_FEEDBACK)}


def _record(
    key: str, id: str, text: str, author: str | None, url: str | None
) -> o.Record:
    found = people.address(key, url) if url else None
    post = found[1] if found else None
    words = o.wording(text)
    named = [*people.posts(key, text), *([post] if post else [])]
    return o.Record(
        id,
        o.digest(words),
        author,
        o.digest(post) if post else None,
        # A record that is only a link has no words that could be equal.
        frozenset(o.digest(p) for p in named) if words else frozenset(),
    )


async def _stored_records(db, decision_id: UUID) -> list[o.Record]:
    """Oldest first, so that new copies join the first record."""
    return [
        o.Record(
            str(r["id"]),
            r["text_key"],
            r["author_ref"],
            r["url_key"],
            frozenset(r["post_keys"]),
            str(r["origin_id"]),
        )
        for r in await rows(
            db,
            """select id,text_key,author_ref,url_key,post_keys,origin_id from intel.feedback_items
    where decision_id=:d order by created_at,import_id,position""",
            d=decision_id,
        )
    ]


@router.post("/feedback/parse", response_model=m.IntelParsed)
async def parse_feedback(body: m.IntelParse, db: DB):
    """A proposal for the owner. Nothing is saved."""
    await s.get_decision(db, body.decision_id)
    key, keep = await s.secret(db), await products(db, body.decision_id)
    if body.csv is not None:
        found = parse.parse_csv(key, body.csv, keep)
    else:
        found = parse.parse_text(key, body.text or "", keep)
    day = await s.today(db)
    items = []
    for i in found.items:
        if i["posted_on"] and i["posted_on"] > day:
            found.problems.append(
                {
                    "line": i["line"],
                    "text": i["text"][:200],
                    "reason": "The date is in the future",
                }
            )
        else:
            items.append(i)
    stored = await _stored_records(db, body.decision_id)
    names = {r.id: r.id for r in stored}
    new = []
    for i in items:
        r = _record(key, f"line {i['line']}", i["text"], i["author_ref"], i["url"])
        new.append(r)
        names[r.id] = r.id
    joined = o.assign(new, stored)
    first_of: dict[str, str] = {}
    exact: dict[tuple, str] = {}
    for r in stored:
        first_of.setdefault(r.origin or "", r.id)
        exact.setdefault((r.text_key, r.url_key, r.author), r.id)
    for i, r in zip(items, new, strict=True):
        origin = joined[r.id]
        other = first_of.setdefault(origin, r.id)
        twin = exact.setdefault((r.text_key, r.url_key, r.author), r.id)
        # Equal words of unknown people are no duplicate: it may be two people.
        certain = r.url_key or r.author
        i["same_origin_as"] = other if other != r.id else None
        i["duplicate_of"] = twin if twin != r.id and certain else None
    return {
        "import_id": uuid4(),
        "items": items,
        "problems": sorted(found.problems, key=lambda p: p["line"]),
        "masked": found.masked,
        "note": "Names can remain in the text. Read every comment before you save it.",
    }


@router.post("/feedback", response_model=m.IntelImported)
async def add_feedback(body: m.IntelImport, db: DB):
    """Saves an import once. Sending it again changes nothing."""
    decision = await s.own(db, body.decision_id)
    old = await first(
        db,
        "select decision_id from intel.feedback_imports where id=:i",
        i=body.import_id,
    )
    if old and old["decision_id"] != body.decision_id:
        conflict("This import belongs to another decision", "duplicate")
    if not old:
        await _save_import(db, decision, body)
    day = await s.today(db)
    everything = await rows(
        db, FEEDBACK + " where f.decision_id=:d", d=body.decision_id
    )
    mine = sorted(
        (i for i in everything if i["import_id"] == body.import_id),
        key=lambda i: i["position"],
    )
    return {
        "items": [item_out(i, day) for i in mine],
        "counts": s.count_items(everything, await s.asked_of(db, body.decision_id)),
        "added": 0 if old else len(mine),
        "already": len(mine) if old else 0,
    }


async def _save_import(db, decision: s.Row, body: m.IntelImport) -> None:
    day = await s.today(db)
    if any(i.posted_on and i.posted_on > day for i in body.items):
        s.refuse(422, "validation_error", "A date is in the future")
    await s.lock_hypothesis(db, decision)
    key, keep = await s.secret(db), await products(db, decision["id"])
    authors = [i.author for i in body.items if i.author and " " in i.author.strip()]
    data, records = [], []
    for position, i in enumerate(body.items):
        text = people.without_people(
            key,
            i.text,
            [
                *(a for a in authors if a.casefold() in i.text.casefold()),
                i.author or "",
            ],
            keep,
        )[0]
        source = people.without_people(key, i.source, keep=keep)[0][:300]
        found = people.address(key, i.url) if i.url else None
        if i.url and not found:
            s.refuse(
                422,
                "validation_error",
                f"Item {position + 1}: the address is not valid",
            )
        author = people.reference(key, i.author) if i.author else i.author_ref
        r = _record(key, str(uuid4()), text, author, found[0] if found else None)
        records.append(r)
        data.append(
            {
                "id": UUID(r.id),
                "decision_id": decision["id"],
                "import_id": body.import_id,
                "position": position,
                "text": text,
                "author_ref": author,
                "source": source,
                "url": found[0] if found else None,
                "posted_on": i.posted_on,
                "kind": i.kind,
                "private": i.private,
                "counterexample": i.counterexample,
                "text_key": r.text_key,
                "url_key": r.url_key,
                "post_keys": sorted(r.post_keys),
            }
        )
    stored = await _stored_records(db, decision["id"])
    joined = o.assign(records, stored)
    known = {r.origin for r in stored}
    await s.insert_many(
        db,
        "origin_groups",
        [
            {
                "id": UUID(origin),
                "decision_id": decision["id"],
                "made_by": "rule",
                "reason": "Same address, or the same text naming the same post",
            }
            for origin in dict.fromkeys(joined.values())
            if origin not in known
        ],
    )
    await s.insert(
        db,
        "feedback_imports",
        {
            "id": body.import_id,
            "decision_id": decision["id"],
            "asked_group": body.asked.group if body.asked else None,
            "asked_of": body.asked.of if body.asked else None,
        },
    )
    for d, r in zip(data, records, strict=True):
        d["origin_id"] = UUID(joined[r.id])
    await s.insert_many(db, "feedback_items", data)
    await s.log(db, "created", "feedback_import", body.import_id)


@router.get("/feedback", response_model=m.IntelFeedbackPage)
async def feedback(
    decision_id: UUID,
    db: DB,
    page: Page,
    origin_id: UUID | None = None,
    kind: m.FeedbackKind | None = None,
):
    """`counts` and `notes` cover everything that matches, not only this page."""
    day = await s.today(db)
    found = [
        item_out(i, day)
        for i in await rows(
            db,
            FEEDBACK
            + """ where f.decision_id=:d and f.origin_id=coalesce(cast(:o as uuid),f.origin_id)
    and f.kind=coalesce(:k,f.kind) order by f.created_at desc,f.position,f.id""",
            d=decision_id,
            o=origin_id,
            k=kind,
        )
    ]
    counts = s.count_items(found, await s.asked_of(db, decision_id))
    return page.page(found) | {
        "counts": counts,
        "notes": rules.feedback_notes(
            found, counts["origins"], counts["denominator"] is not None
        ),
        "can_undo": bool(await s.newest_regrouping(db, decision_id, "origins")),
    }


@router.patch("/feedback/{id}", response_model=m.IntelFeedback)
async def edit_feedback(id: UUID, body: m.IntelFeedbackPatch, db: DB):
    """Corrects what the owner said about a record. Its text stays."""
    decision, _ = await s.owned(db, "feedback_items", id, body.version)
    if change := s.sent(body):
        await s.update(db, "feedback_items", id, change)
        await s.remember(
            db, decision["id"], "corrected", "A feedback record was corrected"
        )
        await s.log(db, "updated", "feedback", id)
    return item_out(await one(db, FEEDBACK + " where f.id=:i", i=id), await s.today(db))


@router.delete("/feedback/{id}", status_code=204)
async def delete_feedback(id: UUID, db: DB):
    decision, _ = await s.owned(db, "feedback_items", id)
    await execute(db, "delete from intel.feedback_items where id=:i", i=id)
    await s.remember(db, decision["id"], "corrected", "A feedback record was deleted")
    await s.log(db, "deleted", "feedback", id)


async def count_all(db, decision_id: UUID) -> tuple[list[s.Row], s.Row]:
    items = await rows(
        db,
        "select id,import_id,origin_id,kind,counterexample from intel.feedback_items where decision_id=:d order by id",
        d=decision_id,
    )
    return items, s.count_items(items, await s.asked_of(db, decision_id))


# Origins


async def origins_out(db, decision_id: UUID, undone: str | None = None) -> s.Row:
    return {
        "items": await rows(
            db,
            """select g.id,g.made_by as by,g.reason,array_agg(f.id order by f.created_at,f.position) item_ids
    from intel.origin_groups g join intel.feedback_items f on f.origin_id=g.id where g.decision_id=:d
    group by g.id order by g.created_at,g.id""",
            d=decision_id,
        ),
        "undone": undone,
        "can_undo": bool(await s.newest_regrouping(db, decision_id, "origins")),
    }


@router.get("/origins", response_model=m.IntelOrigins)
async def origins(decision_id: UUID, db: DB):
    await s.get_decision(db, decision_id)
    return await origins_out(db, decision_id)


async def _own_items(db, ids: list[UUID]) -> tuple[s.Row, list[s.Row]]:
    found = await one(
        db, "select decision_id from intel.feedback_items where id=:i", i=ids[0]
    )
    decision = await s.own(db, found["decision_id"])
    return decision, await s.members(db, decision["id"], "feedback_items", ids)


async def _regroup(
    db, decision_id: UUID, action: str, reason: str, items: list[s.Row], origin: UUID
) -> None:
    group = await one(
        db, "select made_by,reason from intel.origin_groups where id=:i", i=origin
    )
    await s.insert(
        db,
        "regroupings",
        {
            "decision_id": decision_id,
            "target": "origins",
            "action": action,
            "reason": reason,
            "before": {
                "items": {str(i["id"]): str(i["origin_id"]) for i in items},
                "group": {"id": str(origin), **group},
            },
        },
    )
    await execute(
        db,
        "update intel.origin_groups set made_by='owner',reason=:r where id=:i",
        r=reason,
        i=origin,
    )
    await execute(
        db,
        "update intel.feedback_items set origin_id=:o,version=version+1 where id=any(:ids) and origin_id<>:o",
        o=origin,
        ids=[i["id"] for i in items],
    )
    await s.log(
        db, action + "d" if action == "merge" else action, "origins", decision_id
    )


@router.post("/origins/merge", response_model=m.IntelOrigins)
async def merge_origins(body: m.IntelMerge, db: DB):
    """Joins the whole origins of these records, so that no copy is left behind."""
    decision, chosen = await _own_items(db, body.item_ids)
    groups = list({i["origin_id"] for i in chosen})
    if len(groups) < 2:
        conflict("These records already share one origin")
    items = await rows(
        db,
        """select * from intel.feedback_items where decision_id=:d and origin_id=any(:g)
    order by created_at,position,id for update""",
        d=decision["id"],
        g=groups,
    )
    await _regroup(
        db, decision["id"], "merge", body.reason, items, items[0]["origin_id"]
    )
    return await origins_out(db, decision["id"])


@router.post("/origins/split", response_model=m.IntelOrigins)
async def split_origins(body: m.IntelSplit, db: DB):
    """These records become one origin of their own."""
    decision, chosen = await _own_items(db, body.item_ids)
    groups = {i["origin_id"] for i in chosen}
    if len(groups) > 1:
        s.refuse(422, "validation_error", "Choose records of one origin")
    size = await one(
        db,
        "select count(*) n from intel.feedback_items where origin_id=:o",
        o=groups.pop(),
    )
    if size["n"] == len(chosen):
        conflict("Nothing would be left in this origin")
    new = await s.insert(
        db,
        "origin_groups",
        {"decision_id": decision["id"], "made_by": "owner", "reason": body.reason},
    )
    await _regroup(db, decision["id"], "split", body.reason, chosen, new["id"])
    return await origins_out(db, decision["id"])


@router.post("/origins/undo", response_model=m.IntelOrigins)
async def undo_origins(body: m.IntelUndo, db: DB):
    """Takes back the owner's last merge or split. Later records stay where they are."""
    await s.own(db, body.decision_id)
    last = await s.newest_regrouping(db, body.decision_id, "origins")
    if not last:
        return await origins_out(db, body.decision_id)
    groups: dict[str, list[UUID]] = {}
    for item, origin in last["before"]["items"].items():
        groups.setdefault(origin, []).append(UUID(item))
    for origin, ids in groups.items():
        await execute(
            db,
            "update intel.feedback_items set origin_id=:o,version=version+1 where id=any(:ids) and origin_id<>:o",
            o=UUID(origin),
            ids=ids,
        )
    group = last["before"]["group"]
    await execute(
        db,
        "update intel.origin_groups set made_by=:b,reason=:r where id=:i",
        b=group["made_by"],
        r=group["reason"],
        i=UUID(group["id"]),
    )
    await execute(
        db, "update intel.regroupings set undone=true where id=:i", i=last["id"]
    )
    await s.log(db, "undone", "origins", body.decision_id)
    return await origins_out(
        db, body.decision_id, f"{last['action'].capitalize()}: {last['reason']}"
    )


# Clusters

CLUSTER = (
    "select c.*,c.trigger_text as trigger from intel.clusters c where not c.hidden"
)


async def clusters_out(db, found: list[s.Row]) -> list[s.Row]:
    if not found:
        return []
    day = await s.today(db)
    inside: dict[UUID, list[s.Row]] = {c["id"]: [] for c in found}
    for i in await rows(
        db,
        FEEDBACK
        + " where x.cluster_id=any(:ids) order by f.created_at,f.position,f.id",
        ids=list(inside),
    ):
        inside[i["cluster_id"]].append(item_out(i, day))
    asked = await s.asked_of(db, found[0]["decision_id"])
    result = []
    for c in found:
        items = inside[c["id"]]
        kinds = Counter(i["kind"] for i in items)
        result.append(
            c
            | {
                "item_ids": [i["id"] for i in items],
                "counts": s.count_items(items, asked),
                "by_kind": {k: kinds[k] for k in parse.KINDS},
                "counterexamples": sum(i["counterexample"] for i in items),
                "stale": sum(i["stale"] is True for i in items),
            }
        )
    return result


async def _cluster(db, id: UUID) -> s.Row:
    return (await clusters_out(db, [await one(db, CLUSTER + " and c.id=:i", i=id)]))[0]


async def all_clusters(db, decision_id: UUID, undone: str | None = None) -> s.Row:
    found = await rows(
        db, CLUSTER + " and c.decision_id=:d order by c.created_at,c.id", d=decision_id
    )
    return {
        "items": await clusters_out(db, found),
        "next_cursor": None,
        "undone": undone,
        "can_undo": bool(await s.newest_regrouping(db, decision_id, "clusters")),
    }


@router.get("/clusters", response_model=m.IntelClusters)
async def clusters(decision_id: UUID, db: DB, page: Page):
    found = await page.query(
        db, CLUSTER + " and c.decision_id=:d order by c.created_at,c.id", d=decision_id
    )
    return found | {
        "items": await clusters_out(db, found["items"]),
        "can_undo": bool(await s.newest_regrouping(db, decision_id, "clusters")),
    }


async def _put_items(db, decision_id: UUID, cluster_id: UUID, ids: list[UUID]) -> None:
    """A record is in one cluster at most. Choosing it here moves it."""
    await s.members(db, decision_id, "feedback_items", ids)
    await execute(
        db,
        """update intel.clusters set version=version+1 where id<>:c and id in
    (select cluster_id from intel.memberships where item_id=any(cast(:ids as uuid[])))""",
        c=cluster_id,
        ids=ids,
    )
    await execute(
        db,
        "delete from intel.memberships where cluster_id=:c or item_id=any(cast(:ids as uuid[]))",
        c=cluster_id,
        ids=ids,
    )
    await s.insert_many(
        db,
        "memberships",
        [
            {"decision_id": decision_id, "cluster_id": cluster_id, "item_id": i}
            for i in dict.fromkeys(ids)
        ],
    )


def _words(data: s.Row) -> s.Row:
    data = dict(data)
    if "trigger" in data:
        data["trigger_text"] = data.pop("trigger")
    return data


async def create_cluster(db, body: m.IntelClusterInput) -> UUID:
    ids = list(dict.fromkeys(body.item_ids))
    if await first(
        db,
        "select item_id from intel.memberships where item_id=any(cast(:ids as uuid[])) limit 1",
        ids=ids,
    ):
        conflict("A record is already in another group", "in_cluster")
    c = await s.insert(db, "clusters", _words(body.model_dump(exclude={"item_ids"})))
    await _put_items(db, body.decision_id, c["id"], ids)
    await s.log(db, "created", "cluster", c["id"])
    return c["id"]


@router.post("/clusters", response_model=m.IntelCluster)
async def add_cluster(body: m.IntelClusterInput, db: DB):
    await s.own(db, body.decision_id)
    return await _cluster(db, await create_cluster(db, body))


async def _shown_cluster(
    db, id: UUID, version: int | None = None
) -> tuple[s.Row, s.Row]:
    decision, c = await s.owned(db, "clusters", id)
    await one(db, CLUSTER + " and c.id=:i", i=id)  # 404 after a merge
    if version is not None:
        check(version, c["version"])
    return decision, c


@router.patch("/clusters/{id}", response_model=m.IntelCluster)
async def edit_cluster(id: UUID, body: m.IntelClusterPatch, db: DB):
    decision, _ = await _shown_cluster(db, id, body.version)
    change = _words(s.sent(body))
    ids = change.pop("item_ids", None)
    await s.update(db, "clusters", id, change)
    if ids is not None:
        await _put_items(db, decision["id"], id, ids)
    await s.log(db, "updated", "cluster", id)
    return await _cluster(db, id)


@router.delete("/clusters/{id}", status_code=204)
async def delete_cluster(id: UUID, db: DB):
    """The records stay. A merge or split of this group can no longer be undone."""
    decision, _ = await _shown_cluster(db, id)
    await execute(
        db,
        """update intel.regroupings set undone=true where decision_id=:d and target='clusters'
    and (jsonb_exists(before->'clusters',:c) or before->>'made'=:c)""",
        d=decision["id"],
        c=str(id),
    )
    await execute(db, "delete from intel.clusters where id=:i", i=id)
    await s.log(db, "deleted", "cluster", id)


async def _inside(db, ids: list[UUID]) -> dict[str, list[str]]:
    found: dict[str, list[str]] = {str(i): [] for i in ids}
    for r in await rows(
        db,
        "select cluster_id,item_id from intel.memberships where cluster_id=any(:ids)",
        ids=ids,
    ):
        found[str(r["cluster_id"])].append(str(r["item_id"]))
    return found


async def _move(db, ids: list[UUID], cluster_id: UUID) -> None:
    await execute(
        db,
        "update intel.memberships set cluster_id=:c where item_id=any(cast(:ids as uuid[]))",
        c=cluster_id,
        ids=ids,
    )


async def _touch(db, ids: list[UUID], hidden: UUID | None = None) -> None:
    await execute(
        db,
        "update intel.clusters set version=version+1,hidden=(id is not distinct from cast(:h as uuid)) where id=any(:ids)",
        ids=ids,
        h=hidden,
    )


@router.post("/clusters/{id}/merge", response_model=m.IntelClusters)
async def merge_clusters(id: UUID, body: m.IntelClusterMerge, db: DB):
    """This group keeps its words and takes the records of the other one."""
    if id == body.other_id:
        conflict("Choose another group")
    decision, _ = await _shown_cluster(db, id)
    other = await one(db, CLUSTER + " and c.id=:i", i=body.other_id)
    if other["decision_id"] != decision["id"]:
        s.refuse(422, "validation_error", "A record does not belong to this decision")
    before = await _inside(db, [id, body.other_id])
    await s.insert(
        db,
        "regroupings",
        {
            "decision_id": decision["id"],
            "target": "clusters",
            "action": "merge",
            "reason": f"{other['task']}",
            "before": {"clusters": before, "made": None},
        },
    )
    await _move(db, [UUID(i) for i in before[str(body.other_id)]], id)
    await _touch(db, [id, body.other_id], body.other_id)
    await s.log(db, "merged", "clusters", decision["id"])
    return await all_clusters(db, decision["id"])


@router.post("/clusters/{id}/split", response_model=m.IntelClusters)
async def split_cluster(id: UUID, body: m.IntelClusterSplit, db: DB):
    decision, c = await _shown_cluster(db, id)
    before = await _inside(db, [id])
    chosen = list(dict.fromkeys(body.item_ids))
    if {str(i) for i in chosen} - set(before[str(id)]):
        s.refuse(422, "validation_error", "A record is not in this group")
    if len(chosen) == len(before[str(id)]):
        conflict("Nothing would be left in this group")
    new = await s.insert(
        db,
        "clusters",
        {"decision_id": decision["id"], "task": body.task}
        | {k: c[k] for k in ("trigger_text", "friction", "consequence")},
    )
    await s.insert(
        db,
        "regroupings",
        {
            "decision_id": decision["id"],
            "target": "clusters",
            "action": "split",
            "reason": body.task,
            "before": {"clusters": before, "made": str(new["id"])},
        },
    )
    await _move(db, chosen, new["id"])
    await _touch(db, [id])
    await s.log(db, "split", "clusters", decision["id"])
    return await all_clusters(db, decision["id"])


@router.post("/clusters/undo", response_model=m.IntelClusters)
async def undo_clusters(body: m.IntelUndo, db: DB):
    """Takes back the last merge or split. What the owner moved elsewhere since stays."""
    await s.own(db, body.decision_id)
    last = await s.newest_regrouping(db, body.decision_id, "clusters")
    if not last:
        return await all_clusters(db, body.decision_id)
    before, made = last["before"]["clusters"], last["before"]["made"]
    involved = [UUID(c) for c in before] + ([UUID(made)] if made else [])
    now_in = await _inside(db, involved)
    still = {i for ids in now_in.values() for i in ids}
    for c, ids in before.items():
        await _move(db, [UUID(i) for i in ids if i in still], UUID(c))
    if made:  # a split: everything that joined the new group goes back as well
        known = set(before[next(iter(before))])
        await _move(
            db,
            [UUID(i) for i in now_in[made] if i not in known],
            UUID(next(iter(before))),
        )
    await _touch(db, involved, UUID(made) if made else None)
    await execute(
        db, "update intel.regroupings set undone=true where id=:i", i=last["id"]
    )
    await s.log(db, "undone", "clusters", body.decision_id)
    return await all_clusters(
        db, body.decision_id, f"{last['action'].capitalize()}: {last['reason']}"
    )
