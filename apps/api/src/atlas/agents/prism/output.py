"""Allowlisted research context, citations and approval-bound handoffs."""

from dataclasses import fields
from uuid import UUID

from fastapi import APIRouter

from atlas.core.auth import Once
from atlas.core.db import DB, conflict, rows
from atlas.core.models import Artifact, Handoff, Transfer
from atlas.core.records import artifact, transfer
from atlas.core.secrets import mask

from . import citations, lab, library, reviews, shared
from . import models as m
from . import store as s

router = APIRouter()


def clean(value):
    if isinstance(value, str):
        return mask(value)
    if isinstance(value, list):
        return [clean(x) for x in value]
    if isinstance(value, dict):
        return {k: clean(x) for k, x in value.items()}
    return value


@router.post("/exports", response_model=Artifact)
async def export(body: m.PrismExport, db: DB, once: Once):
    if once.cached:
        return once.cached
    if not body.paper_ids:
        s.invalid("Choose papers for the export.")
    refs = {p["id"]: p for p in await s.paper_refs(db, body.paper_ids)}
    papers = [
        citations.Citation(
            **{f.name: clean(refs[id][f.name]) for f in fields(citations.Citation)}
        )
        for id in dict.fromkeys(body.paper_ids)
    ]
    formatter, mime = {
        "bibtex": (citations.bibtex, "application/x-bibtex"),
        "csv": (citations.csv_text, "text/csv"),
        "md": (citations.markdown, "text/markdown"),
    }[body.format]
    return await once.save(
        await artifact(
            db,
            "prism",
            "citations",
            f"PRISM citations ({body.format})",
            formatter(papers),
            None,
            mime=mime,
        )
    )


async def handoff(db, body, once, title, kind, text):
    item = await artifact(db, "prism", kind, title, text, None)
    return await transfer(
        db,
        Transfer(
            to=body.to,
            intent="Examine the attached research record.",
            artifact_ids=[item["id"]],
            note=mask(body.note),
            expected_output="Review the evidence and suggest a next step.",
        ),
        once,
    )


def reviewed(row):
    return m.PrismReview.model_validate(row).model_dump(mode="json") | {
        "paper": row["paper"]
    }


@router.post("/reviews/{id}/share", response_model=Handoff)
async def share_review(id: UUID, body: m.PrismShare, db: DB, once: Once):
    if once.cached:
        return once.cached
    r = await s.lock(db, "reviews", id)
    if r["status"] != "final":
        conflict("Mark the review final before sharing.")
    data = reviewed(await reviews.review(id, db))
    result = await handoff(
        db,
        body,
        once,
        "PRISM review · " + mask(data["paper"]["title"])[:100],
        "paper_review",
        shared.review(data),
    )
    await s.insert(db, "shares", review_id=id, handoff_id=result["id"])
    return result


@router.post("/experiments/{id}/share", response_model=Handoff)
async def share_plan(id: UUID, body: m.PrismShare, db: DB, once: Once):
    if once.cached:
        return once.cached
    await lab.require(db, id, {"locked"})
    p = await lab.experiment(id, db)
    data = m.PrismExperiment.model_validate(p).model_dump(
        mode="json", exclude={"runs", "finding", "blockers"}
    )
    refs = await rows(
        db,
        "select title from research.papers where id=any(cast(:ids as uuid[])) order by title,id",
        ids=p["paper_ids"],
    )
    return await handoff(
        db,
        body,
        once,
        "PRISM plan · " + mask(p["title"])[:100],
        "experiment",
        shared.plan(data, refs),
    )


async def paper_context(id, db):
    if id is None:
        s.invalid("Choose a paper.")
    p = await library.paper(id, db)
    return clean(
        {
            k: p[k]
            for k in (
                "id",
                "title",
                "authors",
                "year",
                "doi",
                "arxiv_id",
                "source",
                "identifiers",
                "access",
                "publication_status",
                "reviews",
            )
        }
    )


async def review_context(id, db):
    if id is None:
        s.invalid("Choose a review.")
    data = reviewed(await reviews.review(id, db))
    # The model may receive metadata and evidence counts. No manuscript excerpts.
    return clean(
        {
            k: data[k]
            for k in ("id", "status", "basis", "paper", "version_id", "blockers")
        }
        | {
            "claims": [
                {
                    "by": c["by"],
                    "kind": c["kind"],
                    "stance": c["stance"],
                    "missing_numbers": c["missing_numbers"],
                    "evidence": [
                        {
                            k: e[k]
                            for k in (
                                "paper_title",
                                "version_id",
                                "page",
                                "section",
                                "relation",
                            )
                        }
                        for e in c["evidence"]
                    ],
                }
                for c in data["claims"]
            ],
            "results": [
                {k: t[k] for k in ("metric", "unit", "dataset", "split", "value", "n")}
                for t in data["results"]
            ],
        }
    )


async def plan_context(id, db):
    if id is None:
        s.invalid("Choose an experiment.")
    p = await lab.experiment(id, db)
    return clean(
        {
            k: p[k]
            for k in ("id", "title", "status", "metric", "plan_sha256", "blockers")
        }
        | {
            "runs": [
                {k: r[k] for k in ("origin", "status", "outcome")} for r in p["runs"]
            ]
        }
    )
