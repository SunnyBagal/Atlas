"""Preregistered plans and owner-approved isolated runs."""

import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException

from atlas.agents.forge import sandbox
from atlas.core import assist
from atlas.core.auth import Once
from atlas.core.db import DB, Page, conflict, engine, now, one, rows
from atlas.core.jobs import enqueue
from atlas.core.models import ListPage
from atlas.core.process import limited
from atlas.core.secrets import mask

from . import models as m
from . import rules
from . import store as s

router = APIRouter()
PLANS = """select e.*,array(select paper_id from research.experiment_papers where experiment_id=e.id order by paper_id) paper_ids from research.experiments e"""
RUNS = """select x.*,coalesce(r.status,'succeeded') status,r.started_at job_start,r.finished_at job_end
from research.runs x left join core.runs r on r.id=x.run_id"""


def display(row):
    if row["origin"] == "sandbox":
        row["started_at"] = row["job_start"]
        row["finished_at"] = row["finished_at"] or row["job_end"]
        if row["status"] in ("failed", "cancelled") and not row["problem"]:
            row["problem"] = "The run did not finish."
    return row


async def hydrate(db, items):
    plans = {p["id"]: p for p in items}
    for p in items:
        p.update(blockers=rules.plan_blockers(p), deviations=[], runs=[])
    for d in await rows(
        db,
        "select experiment_id,created_at at,text from research.deviations where experiment_id=any(cast(:ids as uuid[])) order by created_at,id",
        ids=list(plans),
    ):
        plans[d["experiment_id"]]["deviations"].append(d)
    for r in await rows(
        db,
        RUNS
        + " where x.experiment_id=any(cast(:ids as uuid[])) order by x.created_at,x.id",
        ids=list(plans),
    ):
        plans[r["experiment_id"]]["runs"].append(display(r))
    return [s.select_fields(m.PrismExperiment, p) for p in items]


@router.get("/experiments", response_model=ListPage[m.PrismExperiment])
async def experiments(db: DB, page: Page):
    result = await page.query(db, PLANS + " order by e.updated_at desc,e.id")
    result["items"] = await hydrate(db, result["items"])
    return result


@router.get("/experiments/{id}", response_model=m.PrismExperiment)
async def experiment(id: UUID, db: DB):
    return (await hydrate(db, [await one(db, PLANS + " where e.id=:id", id=id)]))[0]


@router.post("/experiments", response_model=m.PrismExperiment)
async def design(body: m.PrismPlan, db: DB, once: Once):
    if once.cached:
        return once.cached
    p = await s.insert(db, "experiments", **body.model_dump(exclude={"paper_ids"}))
    await s.link(db, "experiment", p["id"], body.paper_ids)
    await s.log(db, "experiment", p["id"], "created")
    return await once.save(await experiment(p["id"], db))


async def require(db, id, states, version=None):
    p = await s.lock(db, "experiments", id, version)
    if p["status"] not in states:
        conflict(
            "The experiment is in the wrong state.",
            "locked" if p["status"] == "locked" else "invalid_state",
        )
    return p


async def bump(db, p, **fields):
    await s.update(db, "experiments", p["id"], version=p["version"] + 1, **fields)
    await s.log(db, "experiment", p["id"], fields.get("status", "updated"))
    return await experiment(p["id"], db)


@router.patch("/experiments/{id}", response_model=m.PrismExperiment)
async def edit(id: UUID, body: m.PrismPlanEdit, db: DB):
    p = await require(db, id, {"design"}, body.version)
    data = s.edited(m.PrismPlan, await experiment(id, db), body)
    ids = data.pop("paper_ids")
    if "paper_ids" in body.model_fields_set:
        await s.link(db, "experiment", id, ids)
    return await bump(db, p, **data)


@router.post("/experiments/{id}/lock", response_model=m.PrismExperiment)
async def freeze(id: UUID, body: m.PrismVersion, db: DB, once: Once):
    if once.cached:
        return once.cached
    p = await require(db, id, {"design"}, body.version)
    design = await experiment(id, db)
    if design["blockers"]:
        conflict("Complete the plan before locking.", "blocked")
    return await once.save(
        await bump(db, p, status="locked", plan_sha256=rules.plan_hash(design))
    )


@router.post("/experiments/{id}/deviations", response_model=m.PrismExperiment)
async def deviate(id: UUID, body: m.PrismDeviate, db: DB, once: Once):
    if once.cached:
        return once.cached
    p = await require(db, id, {"locked"}, body.version)
    await s.insert(db, "deviations", experiment_id=id, text=body.text)
    return await once.save(await bump(db, p))


@router.post("/experiments/{id}/finish", response_model=m.PrismExperiment)
async def finish(id: UUID, body: m.PrismFinish, db: DB, once: Once):
    if once.cached:
        return once.cached
    p = await require(db, id, {"locked"}, body.version)
    runs = (await experiment(id, db))["runs"]
    if not body.finding.strip():
        s.invalid("Enter a finding.")
    if not any(r["outcome"] not in (None, "not_run") for r in runs):
        conflict("Record the outcome of at least one run.")
    if any(s.state(r["status"]) == "running" for r in runs):
        conflict("Wait for the run to end.")
    return await once.save(await bump(db, p, status="finished", finding=body.finding))


@router.post("/experiments/{id}/abandon", response_model=m.PrismExperiment)
async def abandon(id: UUID, body: m.PrismAbandon, db: DB, once: Once):
    if once.cached:
        return once.cached
    p = await require(db, id, {"design", "locked"}, body.version)
    return await once.save(await bump(db, p, status="abandoned", finding=body.reason))


async def run(db, id):
    return display(await one(db, RUNS + " where x.id=:id", id=id))


@router.post("/experiments/{id}/runs", response_model=m.PrismRun)
async def record(id: UUID, body: m.PrismRecorded, db: DB, once: Once):
    if once.cached:
        return once.cached
    await require(db, id, {"locked"})
    if body.started_at and body.finished_at and body.finished_at < body.started_at:
        s.invalid("Check the run dates.")
    row = await s.insert(
        db, "runs", experiment_id=id, origin="recorded", **body.model_dump()
    )
    await s.log(db, "experiment_run", row["id"], "recorded")
    return await once.save(await run(db, row["id"]))


@router.patch("/runs/{id}", response_model=m.PrismRun)
async def decide(id: UUID, body: m.PrismRunEdit, db: DB):
    old = await run(db, id)
    await require(db, old["experiment_id"], {"locked"})
    if s.state(old["status"]) == "running":
        conflict("Wait for the run to end.")
    if body.model_fields_set:
        await s.update(db, "runs", id, **body.model_dump(exclude_unset=True))
    await s.log(db, "experiment_run", id)
    return await run(db, id)


@router.post(
    "/experiments/{id}/runs/sandbox", response_model=m.PrismRunning, status_code=202
)
async def queue(id: UUID, body: m.PrismSandbox, db: DB, once: Once):
    if once.cached:
        return once.cached
    await require(db, id, {"locked"})
    digest = rules.digest(body.code)
    if digest != body.approved_sha256:
        conflict("Approve the exact code shown.", "not_approved")
    if not sandbox.SANDBOX.is_file():
        raise HTTPException(503, "The local sandbox is unavailable.")
    key = uuid4()
    job = await enqueue(
        db,
        "prism",
        "prism_run",
        "Run approved experiment",
        {"id": key, "approved_sha256": digest},
        timeout=30,
    )
    await s.insert(
        db,
        "runs",
        id=key,
        experiment_id=id,
        origin="sandbox",
        code=body.code,
        code_sha256=digest,
        seed=body.seed,
        run_id=job["id"],
        environment=f"Python {sys.version.split()[0]}, isolated local sandbox",
    )
    return await once.save({"experiment_run": await run(db, key), "run": job})


async def isolated(code):
    if not sandbox.SANDBOX.is_file():
        raise assist.Failure("The local sandbox is unavailable.")
    with TemporaryDirectory(prefix="atlas-prism-") as directory:
        work = Path(directory).resolve()
        script = work / "program.py"
        script.write_bytes(code.encode("utf-8"))
        # No submission harness or test cases. The program needs only stdout.
        policy = sandbox.policy(work, writes=False)
        rc, out, _ = await limited(
            [
                str(sandbox.SANDBOX),
                "-p",
                policy,
                str(sandbox.PYTHON),
                "-I",
                "-B",
                "-S",
                "-u",
                str(script),
            ],
            b"",
            timeout=10,
            rss_mb=512,
            limit=65536,
            cwd=work,
            env={"HOME": str(work), "LC_ALL": "C", "OMP_NUM_THREADS": "1"},
        )
        return rc, out.decode(errors="replace")


async def perform(job):
    key = job["payload"]["id"]
    async with engine.begin() as db:
        await assist.guard(db, job)
        row = await one(
            db,
            "select * from research.runs where id=:id and run_id=:run and finished_at is null",
            id=key,
            run=job["run_id"],
        )
        await require(db, row["experiment_id"], {"locked"})
    output = None
    problem = None
    try:
        if (
            row["code_sha256"] != job["payload"]["approved_sha256"]
            or rules.digest(row["code"]) != row["code_sha256"]
        ):
            raise assist.Failure("The code does not match the approval.")
        if job["attempts"] != 1:
            raise assist.Failure(
                "A new approval is required to repeat an interrupted program."
            )
        rc, raw = await isolated(row["code"])
        output = mask(raw.replace(chr(0), "�")).encode()[:65536].decode(errors="ignore")
        if rc:
            raise assist.Failure("The program exited with an error.")
        try:
            observations = rules.observations(raw)
            for obs in observations:
                for field in ("name", "unit"):
                    if obs[field]:
                        obs[field] = mask(obs[field])
        except (ValueError, RecursionError, OverflowError):
            raise assist.Failure(
                "The program printed no valid observations JSON on its last line."
            ) from None
    except assist.Failure as exc:
        problem = str(exc)
    except (OSError, ValueError, TimeoutError):
        problem = "The program could not run or exceeded a sandbox limit."
    if problem:
        async with engine.begin() as db:
            await assist.guard(db, job)
            await s.update(
                db, "runs", key, stdout=output, problem=problem, finished_at=now()
            )
        raise assist.Failure(problem)

    async def commit(db):
        await s.update(
            db, "runs", key, stdout=output, observations=observations, finished_at=now()
        )
        return {
            "summary": f"Recorded {len(observations)} observations. Choose an outcome."
        }

    return commit
