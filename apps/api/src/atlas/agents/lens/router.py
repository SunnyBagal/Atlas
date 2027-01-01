import asyncio
import secrets
from datetime import datetime
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import text

from atlas import lens_scorer
from atlas.core.auth import Once
from atlas.core.db import (
    DB,
    Page,
    check,
    conflict,
    encode,
    engine,
    execute,
    first,
    one,
    rows,
    uid,
)
from atlas.core.jobs import cancel, enqueue, get_run
from atlas.core.models import Artifact, Input, ListPage
from atlas.core.records import artifact
from atlas.core.settings import preferences

from . import datasets, scoring
from .report import markdown

router = APIRouter(prefix="/eval")
router.include_router(datasets.router)


class Budget(Input):
    max_calls: int = Field(0, ge=0)
    max_cost_usd: float = Field(0, ge=0)


class Spec(Input):
    name: str = Field(min_length=1)
    decision: str = ""
    target_users: str = ""
    task_boundary: str = ""
    unit_of_analysis: str = "case"
    primary_metric: Literal["pass_rate"] = "pass_rate"
    slices: list[str] = Field(default_factory=list)
    unacceptable_failures: list[str] = Field(default_factory=list)
    max_regressions: int | None = Field(None, ge=0)
    critical_case_ids: list[str] = Field(default_factory=list)
    min_matched: int = Field(1, ge=0)
    acceptable_drop_pp: float = Field(0, ge=0, le=100)
    budget: Budget = Budget.model_validate({})
    decision_rule: str = "Block critical regressions, check regression limit, sample size, then matched drop."


class Contract(Spec):
    id: UUID
    lineage_id: UUID
    revision: int
    version: int
    status: Literal["draft", "locked"]
    locked_at: datetime | None


def flatten(item, key="spec"):
    data = item.pop(key)
    return item | data


FIELDS = "id,lineage_id,revision,version,status,spec,locked_at"


@router.get("/contracts", response_model=ListPage[Contract])
async def contracts(page: Page, db: DB):
    r = await page.query(
        db, f"select {FIELDS} from eval.contracts order by created_at desc"
    )
    r["items"] = [flatten(i) for i in r["items"]]
    return r


async def insert(db, spec, lineage, revision):
    return flatten(
        await one(
            db,
            f"insert into eval.contracts(lineage_id,revision,spec) values(:l,:r,:s) returning {FIELDS}",
            l=lineage,
            r=revision,
            s=encode(spec),
        )
    )


@router.post("/contracts", response_model=Contract)
async def create_contract(body: Spec, db: DB):
    return await insert(db, body.model_dump(), uid(), 1)


@router.get("/contracts/{id}", response_model=Contract)
async def contract(id: UUID, db: DB):
    return flatten(
        await one(db, f"select {FIELDS} from eval.contracts where id=:id", id=id)
    )


@router.patch("/contracts/{id}", response_model=Contract)
async def edit(id: UUID, body: dict, db: DB):
    r = await one(db, "select * from eval.contracts where id=:id for update", id=id)
    if r["status"] != "draft":
        conflict()
    check(body.pop("version", None), r["version"])
    try:
        spec = Spec.model_validate(r["spec"] | body)
    except ValidationError:
        raise HTTPException(422, "Invalid contract")
    await execute(
        db,
        "update eval.contracts set spec=:s,version=version+1 where id=:id",
        id=id,
        s=spec.model_dump_json(),
    )
    return await contract(id, db)


@router.post("/contracts/{id}/lock", response_model=Contract)
async def lock(id: UUID, db: DB):
    if not await first(
        db,
        "update eval.contracts set status='locked',locked_at=now(),version=version+1 where id=:id and status='draft' returning id",
        id=id,
    ):
        conflict()
    return await contract(id, db)


@router.post("/contracts/{id}/revise", response_model=Contract)
async def revise(id: UUID, db: DB):
    c = await one(db, "select * from eval.contracts where id=:id", id=id)
    if c["status"] != "locked":
        conflict()
    await execute(
        db, "select pg_advisory_xact_lock(hashtext(:l))", l=str(c["lineage_id"])
    )
    r = await one(
        db,
        "select max(revision)+1 n from eval.contracts where lineage_id=:l",
        l=c["lineage_id"],
    )
    return await insert(db, c["spec"], c["lineage_id"], r["n"])


class VariantInput(Input):
    label: str
    config: dict


SplitName = Literal["dev", "calibration", "holdout", "unassigned"]


def default_splits() -> list[SplitName]:
    return ["dev", "calibration", "unassigned"]


class Replay(Input):
    contract_id: UUID
    dataset_version_id: UUID
    a: VariantInput
    b: VariantInput
    kind: Literal["replay"]
    splits: list[Literal["dev", "calibration", "holdout", "unassigned"]] = Field(
        default_factory=default_splits
    )


class EvalRun(BaseModel):
    id: UUID
    run_id: UUID
    status: str
    kind: str
    total: int
    completed: int
    comparison_id: UUID | None
    estimate: dict
    created_at: datetime


ER = """select e.id,e.run_id,r.status,r.kind,total,completed,c.id comparison_id,jsonb_build_object('calls',0,'max_cost_usd',0) estimate,e.created_at from eval.runs e join core.runs r on e.run_id=r.id left join eval.comparisons c on c.eval_run_id=e.id"""


@router.get("/runs", response_model=ListPage[EvalRun])
async def runs(db: DB, page: Page):
    return await page.query(db, ER + " order by e.created_at desc")


@router.get("/runs/{id}", response_model=EvalRun)
async def run(id: UUID, db: DB):
    return await one(db, ER + " where e.id=:id", id=id)


async def start(db, body, parent=None):
    c = await contract(body.contract_id, db)
    if c["status"] != "locked":
        conflict("Lock the contract first")
    v = await one(
        db,
        "select splits from eval.dataset_versions where id=:id",
        id=body.dataset_version_id,
    )
    splits = set(body.splits) | {"unassigned"}
    if "holdout" in splits:
        await datasets.expose(db, body.dataset_version_id)
    total = sum(v["splits"][s] for s in splits)
    if not total:
        conflict("No cases in selected splits")
    id = uid()
    r = await enqueue(db, "lens", "replay", c["name"], {"id": id}, parent=parent)
    await execute(
        db,
        "insert into eval.runs(id,run_id,contract_id,version_id,manifest,total) values(:i,:r,:c,:v,:m,:n)",
        i=id,
        r=r["id"],
        c=body.contract_id,
        v=body.dataset_version_id,
        m=body.model_dump_json(),
        n=total,
    )
    return await run(UUID(id), db)


@router.post("/runs", status_code=202, response_model=EvalRun)
async def new_run(body: Replay, db: DB, once: Once):
    return once.cached or await once.save(await start(db, body))


async def retry_eval(db, id):
    row = await one(db, "select manifest from eval.runs where run_id=:id", id=id)
    new = await start(db, Replay.model_validate(row["manifest"]), id)
    return await get_run(new["run_id"], db)


@router.post("/runs/{id}/cancel", response_model=EvalRun)
async def cancel_run(id: UUID, db: DB):
    await cancel((await run(id, db))["run_id"], db)
    return await run(id, db)


@router.post("/runs/{id}/resume", response_model=EvalRun)
async def resume(id: UUID, db: DB):
    e = await one(db, "select * from eval.runs where id=:i for update", i=id)
    r = await get_run(e["run_id"], db)
    if r["status"] not in ("cancelled", "failed"):
        conflict()
    new = await enqueue(
        db, "lens", "replay", r["title"], {"id": str(id)}, parent=r["id"]
    )
    await execute(db, "update eval.runs set run_id=:r where id=:i", i=id, r=new["id"])
    return await run(id, db)


async def perform(job):
    id = job["payload"]["id"]
    async with engine.connect() as db:
        e = await one(db, "select * from eval.runs where id=:i", i=id)
        m = e["manifest"]
        c = await contract(e["contract_id"], db)
        d = await one(
            db,
            """select d.id,d.name,v.number as version,v.sha256,d.is_demo,d.origin from eval.dataset_versions v join eval.datasets d on d.id=v.dataset_id where v.id=:id""",
            id=e["version_id"],
        )
        raw = await rows(
            db,
            "select id,body from eval.cases where version_id=:v and (split is null or split=any(cast(:s as text[]))) order by position",
            v=e["version_id"],
            s=m["splits"],
        )
        blood = (await preferences(db))["blood_flags"]["lens"]
    items = [r["body"] for r in raw if r["body"]["expected"] is not None]
    clean = [{k: r[k] for k in ("id", "expected", "a", "b")} for r in items]
    result, meta = await scoring.score(clean, blood, d.pop("origin") == "synthetic")
    report = await asyncio.to_thread(
        scoring.compare, items, result, c, m | {"excluded": len(raw) - len(items)}
    )
    report.update(
        contract={k: c[k] for k in ("id", "name", "revision", "decision_rule")},
        is_demo=d.pop("is_demo"),
        dataset=d,
        scorer=meta,
    )

    async def commit(db):
        cmp = await one(
            db,
            "insert into eval.comparisons(eval_run_id,report) values(:i,:r) returning id",
            i=id,
            r=encode(report),
        )
        await db.execute(
            text(
                "insert into eval.grades(comparison_id,case_pk,transition) values(:c,:pk,:t)"
            ),
            [
                {
                    "c": cmp["id"],
                    "pk": r["id"],
                    "t": result["transitions"].get(
                        r["body"]["id"], "awaiting_reference"
                    ),
                }
                for r in raw
            ],
        )
        await execute(db, "update eval.runs set completed=total where id=:i", i=id)
        return {
            "summary": f"{c['name']}: {report['gate']['decision']} on {result['matched']} matched cases."
        }

    return commit


class Variant(BaseModel):
    label: str
    eligible: int
    attempted: int
    valid: int
    failed: int
    timeout: int
    missing: int
    excluded: int
    passes: int
    pass_rate: float | None
    conditional_pass_rate: float | None
    latency_ms: dict | None
    cost_usd: float | None


class Comparison(BaseModel):
    id: UUID
    eval_run_id: UUID
    contract: dict
    dataset: dict
    is_demo: bool
    created_at: datetime
    scorer: dict
    variants: dict[str, Variant]
    config_diff: list[dict]
    counts: dict[str, int]
    eligible: int
    matched: int
    matched_delta_pp: float | None
    delta_ci: dict | None
    ci_unavailable_reason: str | None
    slices: list[dict]
    gate: dict
    candidate_lost: int
    awaiting_reference: int
    adjudicated_counts: dict[str, int] | None


CMP = "select id,eval_run_id,created_at,report from eval.comparisons"


@router.get("/comparisons", response_model=ListPage[Comparison])
async def comparisons(db: DB, page: Page):
    r = await page.query(db, CMP + " order by created_at desc")
    r["items"] = [flatten(i, "report") for i in r["items"]]
    return r


@router.get("/comparisons/{id}", response_model=Comparison)
async def comparison(id: UUID, db: DB):
    return flatten(await one(db, CMP + " where id=:i", i=id), "report")


class Category(Input):
    failure_category: str | None


class Override(Input):
    variant: Literal["a", "b"]
    passed: bool
    reason: str = Field(min_length=1)


class CaseRow(BaseModel):
    case_id: str
    transition: str
    expected: int | None
    a: int | None
    b: int | None
    a_latency_ms: float | None
    b_latency_ms: float | None
    tags: list[str]
    failure_category: str | None
    override: Override | None


class Detail(CaseRow):
    input: str | None
    expected_text: str | None
    a_output: str | None
    b_output: str | None
    tools_a: list | None
    tools_b: list | None
    failed_check: str | None
    reviews: list[dict]


CASE = """select c.case_id,c.body,g.id grade,g.transition,g.failure_category,
    (select jsonb_build_object('variant',variant,'passed',passed,'reason',reason) from eval.overrides where grade_id=g.id order by created_at desc limit 1) as override
    from eval.grades g join eval.cases c on g.case_pk=c.id where comparison_id=:i"""


def case_data(row):
    r = flatten(row, "body")
    r["tags"] = r["tags"] or []
    return r


@router.get("/comparisons/{id}/cases", response_model=ListPage[CaseRow])
async def case_list(
    id: UUID,
    db: DB,
    page: Page,
    transition: str = "",
    slice: str = "",
    category: str = "",
    q: str = "",
):
    r = await page.query(
        db,
        CASE
        + """ and (:t='' or transition=:t) and (:s='' or (body->'tags') ? :s)
    and (:cat='' or failure_category=:cat) and strpos(lower(body::text),lower(:q))>0 order by c.position""",
        i=id,
        t=transition,
        s=slice,
        cat=category,
        q=q,
    )
    r["items"] = [case_data(x) for x in r["items"]]
    return r


@router.get("/comparisons/{id}/cases/{case_id:path}", response_model=Detail)
async def detail(id: UUID, case_id: str, db: DB):
    r = case_data(await one(db, CASE + " and case_id=:case", i=id, case=case_id))
    r["failed_check"] = (
        None
        if r["transition"] == "both_pass"
        else "Awaiting reference"
        if r["expected"] is None
        else "Expected binary label " + str(r["expected"])
    )
    r["reviews"] = await rows(
        db,
        "select verdict,note,updated_at as at from eval.reviews where grade_id=:g and verdict is not null",
        g=r["grade"],
    )
    return r


@router.patch("/comparisons/{id}/cases/{case_id:path}", response_model=Detail)
async def category(id: UUID, case_id: str, body: Category, db: DB):
    r = await detail(id, case_id, db)
    await execute(
        db,
        "update eval.grades set failure_category=:f where id=:g",
        f=body.failure_category,
        g=r["grade"],
    )
    return await detail(id, case_id, db)


@router.post("/comparisons/{id}/cases/{case_id:path}/override", response_model=Detail)
async def override(id: UUID, case_id: str, body: Override, db: DB):
    await one(db, "select id from eval.comparisons where id=:i for update", i=id)
    r = await detail(id, case_id, db)
    if r["expected"] is None:
        conflict("Awaiting reference")
    await execute(
        db,
        "insert into eval.overrides(grade_id,variant,passed,reason) values(:g,:variant,:passed,:reason)",
        g=r["grade"],
        **body.model_dump(),
    )
    adjusted = {
        x["grade"]: x["body"]
        for x in await rows(db, CASE, i=id)
        if x["body"]["expected"] is not None
    }
    for o in await rows(
        db,
        "select o.* from eval.overrides o join eval.grades g on o.grade_id=g.id where g.comparison_id=:i order by o.created_at",
        i=id,
    ):
        row = adjusted[o["grade_id"]]
        row[o["variant"]] = row["expected"] if o["passed"] else 1 - row["expected"]
    counts = lens_scorer.score(adjusted.values())["counts"]
    await execute(
        db,
        "update eval.comparisons set report=jsonb_set(report,'{adjudicated_counts}',cast(:v as jsonb)) where id=:i",
        i=id,
        v=encode(counts),
    )
    return await detail(id, case_id, db)


class BlindOutput(BaseModel):
    output: str | None


class BlindReview(BaseModel):
    id: UUID
    input: str | None
    expected_text: str | None
    left: BlindOutput
    right: BlindOutput
    remaining: int


class Revealed(BaseModel):
    revealed: dict[str, Literal["a", "b"]]


@router.get("/reviews/next", response_model=BlindReview | None)
async def blind(comparison_id: UUID, db: DB):
    item = await first(
        db,
        """select g.id,c.body,count(*) over() remaining from eval.grades g join eval.cases c on c.id=g.case_pk
      left join eval.reviews r on g.id=r.grade_id where g.comparison_id=:i and r.verdict is null order by c.position limit 1""",
        i=comparison_id,
    )
    if not item:
        return None
    review = await one(
        db,
        "insert into eval.reviews(grade_id,swapped) values(:g,:s) on conflict(grade_id) do update set grade_id=excluded.grade_id returning id,swapped",
        g=item["id"],
        s=bool(secrets.randbits(1)),
    )
    b = item["body"]
    left, right = ("b", "a") if review["swapped"] else ("a", "b")
    return {
        "id": review["id"],
        "input": b["input"],
        "expected_text": b["expected_text"],
        "left": {"output": b[left + "_output"]},
        "right": {"output": b[right + "_output"]},
        "remaining": item["remaining"],
    }


class Verdict(Input):
    verdict: Literal["left", "right", "tie", "uncertain"]
    note: str | None = None


@router.post("/reviews/{id}", response_model=Revealed)
async def verdict(id: UUID, body: Verdict, db: DB):
    r = await first(
        db,
        "update eval.reviews set verdict=:verdict,note=:note where id=:i and verdict is null returning swapped",
        i=id,
        **body.model_dump(),
    )
    if not r:
        conflict()
    return {
        "revealed": {"left": "b", "right": "a"}
        if r["swapped"]
        else {"left": "a", "right": "b"}
    }


class Format(Input):
    format: Literal["markdown", "json"]


@router.post("/comparisons/{id}/report", response_model=Artifact)
async def report(id: UUID, body: Format, db: DB):
    r = await comparison(id, db)
    e = await one(
        db, "select run_id,manifest from eval.runs where id=:i", i=r["eval_run_id"]
    )
    title = r["contract"]["name"]
    r["configuration_hash"] = datasets.digest(encode(e["manifest"]))
    md = body.format == "markdown"
    if md:
        worse = await rows(
            db,
            """select c.case_id, g.transition, c.body->>'b_status' as b_status
            from eval.grades g join eval.cases c on c.id=g.case_pk
            where g.comparison_id=:id and (g.transition='regressed' or
            (g.transition='unmatched' and c.body->>'a'=c.body->>'expected'
                and c.body->>'b' is null)) order by c.position""",
            id=id,
        )
        content = markdown(r, await contract(r["contract"]["id"], db), e, worse)
    else:
        content = encode(r)
    return await artifact(
        db,
        "lens",
        "report",
        title,
        content,
        e["run_id"],
        "text/markdown" if md else "application/json",
        r["is_demo"],
    )
