"""Versions of one agent's setup, their evaluation, and the step into use and back.

Only `swap` changes what an agent uses. It runs under the lock of the agent, after an
approval of the owner that is still true, or as a return to an earlier version.
"""

from uuid import UUID

from fastapi import APIRouter, HTTPException, Response

from atlas.core.auth import Once, digest
from atlas.core.db import DB, Page, conflict, encode, execute, first, now, one, rows
from atlas.core.jobs import audit
from atlas.core.models import Approval, ListPage, Slug
from atlas.core.records import APP, read_artifact

from . import models as m
from . import paths
from . import setup as rules
from . import store as s

router = APIRouter()
EVALUATION = """select id,revision_id,verdict,kind,title,reasons,comparison_id,report_artifact_id,created_at linked_at,
baseline_id,provider,model,temperature,report_sha256,true covers_revision from architect.evaluations"""
VERDICTS = {"pass": "pass", "block": "blocked", "inconclusive": "inconclusive"}


async def revision_row(db, id: UUID) -> s.Row:
    return await one(db, "select * from architect.revisions where id=:i", i=id)


async def locked(db, id: UUID) -> s.Row:
    """The revision, read after the lock of its agent."""
    await s.restore_undecided(db)
    await s.lock(db, (await revision_row(db, id))["agent"])
    return await revision_row(db, id)


async def latest(db, revision_id: UUID) -> s.Row | None:
    return await first(
        db,
        EVALUATION + " where revision_id=:r order by seq desc limit 1",
        r=revision_id,
    )


async def model_of(db, profile: str) -> s.Row | None:
    return await first(
        db,
        "select provider,model,temperature from core.model_profiles where profile=:p",
        p=profile,
    )


async def blockers(
    db, r: s.Row, used: s.Row | None, evaluation: s.Row | None
) -> list[s.Row]:
    """Everything that stands between this revision and its use."""
    if r["status"] in ("active", "retired"):
        return []
    found: list[s.Row] = []

    def add(code, text):
        found.append({"code": code, "text": text})

    if r["status"] == "awaiting_approval":
        add("waiting", "It waits for your approval.")
    if used and used["sha256"] == r["sha256"]:
        add("no_change", "It is the same as the version in use.")
    model = await model_of(db, r["model_profile"])
    gone = await missing_tools(db, r)
    if gone:
        add("incompatible", f"These tools no longer exist: {', '.join(gone)}.")
    if model is None:
        add("incompatible", "The model profile no longer exists.")
    if evaluation is None:
        add("not_evaluated", "No evaluation is linked.")
        return found
    if evaluation["verdict"] == "blocked":
        add("evaluation", "The evaluation says that it must not be used.")
    elif evaluation["verdict"] == "inconclusive":
        add("evaluation", "The evaluation did not settle it.")
    if evaluation["report_artifact_id"] and not await unchanged(db, evaluation):
        add("report_changed", "The report is missing or changed since it was linked.")
    if evaluation["baseline_id"] != (used["id"] if used else None):
        add("baseline_changed", "Another version is in use since the evaluation.")
    if model and any(evaluation[k] != model[k] for k in model):
        add(
            "model_changed",
            "The model behind this profile changed since the evaluation.",
        )
    return found


async def unchanged(db, evaluation: s.Row) -> bool:
    """The report has the same bytes as on the day it was linked."""
    try:
        _, item = await read_artifact(db, evaluation["report_artifact_id"])
    except HTTPException:
        return False
    return item["sha256"] == evaluation["report_sha256"]


def stops(found: list[s.Row], evaluation: s.Row | None, reason: str) -> list[s.Row]:
    """What is left when the owner gives a reason. A reason replaces a missing or an
    unsettled evaluation, never one that says no."""
    settled = evaluation is not None and evaluation["verdict"] == "blocked"
    excused = {"not_evaluated"} | (set() if settled else {"evaluation"})
    return [
        b
        for b in found
        if b["code"] != "waiting" and not (reason and b["code"] in excused)
    ]


async def missing_tools(db, r: s.Row) -> list[str]:
    known = {t["name"] for t in (await s.registered(db, r["agent"]))["tools"]}
    return sorted(set(r["tools"]) - known)


def changes(old: s.Row | None, new: s.Row) -> s.Row:
    a, b = s.setup_of(old or new), s.setup_of(new)
    return {
        "permission_changes": rules.permission_changes(a["tools"], b["tools"]),
        "budget_change": rules.budget_change(a["budget"], b["budget"]),
    }


async def shown(db, r: s.Row) -> s.Row:
    used = await s.active(db, r["agent"])
    evaluation = await latest(db, r["id"])
    approval = None
    if r["status"] == "awaiting_approval":
        approval = await first(
            db,
            "select approval_id from architect.requests where revision_id=:r order by created_at desc limit 1",
            r=r["id"],
        )
    return (
        r
        | s.setup_of(r)
        | changes(used, r)
        | {
            "evaluation": evaluation,
            "blockers": await blockers(db, r, used, evaluation),
            "approval_id": approval and approval["approval_id"],
        }
    )


@router.get("/revisions", response_model=ListPage[m.ArchitectRevision])
async def revisions(agent: Slug, db: DB, page: Page):
    await s.restore_undecided(db)
    found = await page.query(
        db,
        "select * from architect.revisions where agent=:a order by number desc",
        a=agent,
    )
    found["items"] = [await shown(db, r) for r in found["items"]]
    return found


@router.get("/revisions/{id}", response_model=m.ArchitectRevision)
async def revision(id: UUID, db: DB):
    await s.restore_undecided(db)
    return await shown(db, await revision_row(db, id))


@router.post("/revisions", response_model=m.ArchitectRevision)
async def add_draft(body: m.ArchitectRevisionInput, db: DB, once: Once):
    if once.cached:
        return once.cached
    source = await locked(db, body.from_id)
    if source["agent"] != body.agent:
        s.refuse(422, "validation_error", "This version belongs to another agent")
    r = await s.add_revision(
        db,
        body.agent,
        s.setup_of(source),
        parent_id=source["id"],
        created_by="owner",
        prompt_version=source["prompt_version"],
    )
    await s.log(db, "created", "revision", r["id"])
    return await once.save(await shown(db, r))


@router.patch("/revisions/{id}", response_model=m.ArchitectRevision)
async def edit_draft(id: UUID, body: m.ArchitectRevisionPatch, db: DB):
    r = await locked(db, id)
    if r["status"] != "draft":
        conflict("Only a draft can be changed. Make a new draft from it", "locked")
    if body.expected_sha256 != r["sha256"]:
        conflict("This draft was changed somewhere else", "version_conflict")
    data = body.model_dump(exclude_unset=True, exclude={"expected_sha256"})
    if "tools" in data:
        data["tools"] = sorted(set(data["tools"]))
        known = {t["name"] for t in (await s.registered(db, r["agent"]))["tools"]}
        # A tool that is gone may stay in the draft, so that the rest can be edited.
        unknown = [t for t in data["tools"] if t not in known and t not in r["tools"]]
        if unknown:
            s.refuse(
                422,
                "unknown_tool",
                "This agent's code has no such tool",
                {"tool": unknown[0][:64]},
            )
    data |= data.pop("budget", {})
    new = r | data
    data["sha256"] = rules.fingerprint(r["agent"], s.setup_of(new))
    r = await s.update(db, "revisions", id, data)
    await s.log(db, "updated", "revision", id)
    return await shown(db, r)


@router.delete("/revisions/{id}", status_code=204)
async def delete_draft(id: UUID, db: DB):
    r = await locked(db, id)
    if r["status"] != "draft":
        conflict("Only a draft can be deleted", "locked")
    await execute(db, "delete from architect.revisions where id=:i", i=id)
    await s.log(db, "deleted", "revision", id)
    return Response(status_code=204)


@router.get("/diff", response_model=m.ArchitectDiff)
async def diff(a: UUID, b: UUID, db: DB):
    old, new = await revision_row(db, a), await revision_row(db, b)
    if old["agent"] != new["agent"]:
        s.refuse(422, "validation_error", "Choose two versions of one agent")
    return changes(old, new) | {
        "prompt": rules.prompt_diff(old["prompt"], new["prompt"]),
        "settings": [
            {"field": k, "old": old[k], "new": new[k]}
            for k in ("model_profile",)
            if old[k] != new[k]
        ],
    }


# Evaluation


def _names(config: object, r: s.Row | None, model: s.Row | None) -> bool:
    """The settings name this version. A model or a temperature can be left out, but
    another one than the version uses means that something else was measured."""
    if not isinstance(config, dict):
        return r is None
    if config.get("revision_sha256") != (r["sha256"] if r else None):
        return False
    given = {k: config[k] for k in ("provider", "model", "temperature") if k in config}
    if r is None or not given:
        return True
    if model is None:
        return False
    warmth = given.pop("temperature", None)
    return all(v == model[k] for k, v in given.items()) and (
        warmth is None
        or type(warmth) in (int, float)
        and float(warmth) == float(model["temperature"])
    )


async def _ends(db, r: s.Row, used: s.Row | None) -> dict:
    return {
        "a": (used, await model_of(db, used["model_profile"]) if used else None),
        "b": (r, await model_of(db, r["model_profile"])),
    }


def _candidate(c: s.Row, ends: dict) -> s.Row:
    """A comparison is about this step only when it names both of its ends."""
    return {
        "comparison_id": c["id"],
        "title": f"{c['report']['contract']['name']}: {c['manifest']['a']['label']} and {c['manifest']['b']['label']}"[
            :300
        ],
        "verdict": VERDICTS[c["report"]["gate"]["decision"]],
        "covers_revision": all(
            _names(c["manifest"][k]["config"], *end) for k, end in ends.items()
        ),
        "created_at": c["created_at"],
    }


COMPARISON = """select c.id,c.created_at,c.report,e.manifest from eval.comparisons c
join eval.runs e on e.id=c.eval_run_id"""


@router.get("/revisions/{id}/evaluations", response_model=m.ArchitectEvaluations)
async def evaluations(id: UUID, db: DB):
    r = await revision_row(db, id)
    used = await s.active(db, r["agent"])
    ends = await _ends(db, r, used)
    found = await rows(db, COMPARISON + " order by c.created_at desc,c.id limit 200")
    return {
        "items": [_candidate(c, ends) for c in found],
        "linked": await rows(
            db, EVALUATION + " where revision_id=:r order by seq desc", r=id
        ),
    }


@router.post("/revisions/{id}/evaluation", response_model=m.ArchitectRevision)
async def evaluate(id: UUID, body: m.ArchitectEvaluate, db: DB):
    r = await locked(db, id)
    if r["status"] not in ("draft", "evaluated"):
        conflict("The evaluation of this version no longer changes", "locked")
    used = await s.active(db, r["agent"])
    model = await model_of(db, r["model_profile"]) or {}
    data: s.Row
    if body.comparison_id:
        c = await one(db, COMPARISON + " where c.id=:i", i=body.comparison_id)
        found = _candidate(c, await _ends(db, r, used))
        if not found["covers_revision"]:
            s.refuse(
                422,
                "other_revision",
                "This comparison does not name this version and the one in use, or it used another model or temperature",
            )
        reasons = [str(x) for x in c["report"]["gate"].get("reasons", [])]
        if c["report"]["is_demo"]:
            reasons.append("The cases are synthetic.")
        data = {
            "kind": "comparison",
            "comparison_id": c["id"],
            "verdict": found["verdict"],
            "title": found["title"],
            "reasons": reasons,
        }
    else:
        assert body.report_artifact_id
        _, item = await read_artifact(db, body.report_artifact_id)
        data = {
            "kind": "owner_report",
            "report_artifact_id": item["id"],
            "report_sha256": item["sha256"],
            "verdict": body.verdict,
            "title": item["title"][:300],
            "reasons": ["Your own report. Atlas tested nothing here."],
        }
    await s.insert(
        db,
        "evaluations",
        {
            "agent": r["agent"],
            "revision_id": id,
            "sha256": r["sha256"],
            "baseline_id": used and used["id"],
            **{k: model.get(k) for k in ("provider", "model", "temperature")},
            **data,
        },
    )
    if r["status"] == "draft":
        r = await s.update(db, "revisions", id, {"status": "evaluated"})
    await s.log(db, "evaluated", "revision", id)
    return await shown(db, r)


# Into use


def _reach(agent: str, old: s.Row | None, new: s.Row) -> str:
    """Which work changes. The prompt and the tools reach only the chat."""
    fields = [
        k
        for k, was, now_ in (
            (k, (s.setup_of(old) if old else {}).get(k), v)
            for k, v in s.setup_of(new).items()
        )
        if was != now_
    ]
    if set(fields) <= {"prompt", "tools"}:
        return "Changes the chat only"
    reach = paths.applies_to(agent)
    jobs = dict.fromkeys(j for k in fields for j in reach[k])
    return "Changes: " + ", ".join(paths.label_of(j) for j in jobs)


@router.post("/revisions/{id}/request", response_model=Approval)
async def request(id: UUID, body: m.ArchitectRequest, db: DB, once: Once):
    if once.cached:
        return once.cached
    r = await locked(db, id)
    if r["status"] not in ("draft", "evaluated"):
        conflict("This version cannot be requested now", "locked")
    used = await s.active(db, r["agent"])
    evaluation = await latest(db, id)
    reason = body.without_evaluation_reason.strip()
    left = stops(await blockers(db, r, used, evaluation), evaluation, reason)
    hard = [
        b
        for b in left
        if b["code"] != "not_evaluated"
        and not (
            b["code"] == "evaluation"
            and evaluation
            and evaluation["verdict"] == "inconclusive"
        )
    ]
    if hard:
        conflict(" ".join(b["text"] for b in hard), "blocked")
    if left:
        conflict("Link an evaluation, or say why you go without one", "not_evaluated")
    change = changes(used, r)
    name = f"{r['agent'].upper()} version {r['number']}"
    warning = None
    if evaluation is None:
        warning = f"Not evaluated. Your reason: {reason}"
    elif evaluation["verdict"] == "inconclusive":
        warning = f"The evaluation did not settle it. Your reason: {reason}"
    source = (
        "Your own report"
        if evaluation and evaluation["kind"] == "owner_report"
        else "Comparison"
    )
    preview = ({"warning": warning} if warning else {}) | {
        "agent": r["agent"].upper(),
        "from": f"Version {used['number']}" if used else "The setup in the code",
        "to": f"Version {r['number']}",
        "evaluation": f"{source}, {evaluation['title']}: {evaluation['verdict']}"
        if evaluation
        else "None",
        "applies_to": _reach(r["agent"], used, r),
        "permission_changes": [p["text"] for p in change["permission_changes"]],
        "budget_change": [
            f"{b['field'].replace('_', ' ')}: {b['old']} becomes {b['new']}"
            for b in change["budget_change"]
        ],
        "note": r["note"],
        "sha256": r["sha256"],
        "revision_id": str(id),
        "active_id": str(used["id"]) if used else None,
    }
    wider = any(p["kind"] == "added" for p in change["permission_changes"]) or any(
        b["new"] > b["old"] for b in change["budget_change"]
    )
    suffix = ""
    if warning:
        suffix = ", evaluation not settled" if evaluation else " without an evaluation"
    approval = await one(
        db,
        f"""insert into core.approvals(agent,action,title,risk,preview,affected,payload_hash,expires_at)
    values('loom','promote',:t,:risk,:p,:a,:h,now()+interval '24 hours') returning {APP}""",
        t=f"Promote {name}{suffix}",
        risk="high" if wider or warning else "medium",
        p=encode(preview),
        a=[str(id)],
        h=digest(encode(preview)),
    )
    await s.insert(
        db,
        "requests",
        {
            "agent": r["agent"],
            "approval_id": approval["id"],
            "revision_id": id,
            "sha256": r["sha256"],
            "active_id": used and used["id"],
            "evaluation_id": evaluation and evaluation["id"],
            "back_to": r["status"],
            "reason": reason,
        },
    )
    await s.update(db, "revisions", id, {"status": "awaiting_approval"})
    await s.log(db, "requested", "revision", id, f"Asked to promote {name}")
    return await once.save(approval)


async def decide(db, approval: s.Row, approve: bool) -> str | None:
    """The decision of the owner. Returns why it is stale, or None. The caller holds
    the row of the approval, and everything that it was bound to is read again here."""
    q = await first(
        db,
        "select * from architect.requests where approval_id=:i",
        i=approval["id"],
    )
    if q is None:
        return "This request is not known"
    await s.lock(db, q["agent"])
    if not approve:
        await s.put_back(db, q["revision_id"])
        return None
    r = await revision_row(db, q["revision_id"])
    used = await s.active(db, q["agent"])
    evaluation = await latest(db, r["id"])
    why = None
    if (used and used["id"]) != q["active_id"]:
        why = "Another version is in use since this request"
    elif (evaluation and evaluation["id"]) != q["evaluation_id"]:
        why = "The evaluation changed since this request"
    elif (
        r["status"] != "awaiting_approval"
        or r["sha256"] != q["sha256"]
        or rules.fingerprint(r["agent"], s.setup_of(r)) != q["sha256"]
    ):
        why = "This version changed since this request"
    elif left := stops(
        await blockers(db, r, used, evaluation), evaluation, q["reason"]
    ):
        why = left[0]["text"].rstrip(".")
    if why:
        await s.put_back(db, r["id"])
        return why + ". Nothing was changed."
    await swap(
        db, used, r, "promotion", q["reason"] or r["note"], evaluation, approval["id"]
    )
    return None


async def swap(
    db,
    old: s.Row | None,
    new: s.Row,
    kind: str,
    reason: str,
    evaluation: s.Row | None,
    approval_id: UUID | None = None,
) -> s.Row:
    """The caller holds the lock of the agent and has read both rows under it."""
    if old:
        await s.update(db, "revisions", old["id"], {"status": "retired"})
    await s.update(
        db, "revisions", new["id"], {"status": "active", "activated_at": now()}
    )
    release = await s.insert(
        db,
        "releases",
        {
            "agent": new["agent"],
            "from_id": old and old["id"],
            "to_id": new["id"],
            "kind": kind,
            "reason": reason,
            "evaluation_id": evaluation and evaluation["id"],
            "approval_id": approval_id,
            **changes(old, new),
        },
    )
    await audit(
        db,
        "promoted" if kind == "promotion" else "rolled_back",
        "revision",
        new["id"],
        f"{new['agent'].upper()} now uses version {new['number']}",
    )
    return release


RELEASE = """select x.*,a.number a_number,a.sha256 a_sha,b.number b_number,b.sha256 b_sha,
(select count(*)::int from core.runs r where r.revision_id=x.from_id and r.status in ('queued','running')) running_on_old
from architect.releases x left join architect.revisions a on a.id=x.from_id join architect.revisions b on b.id=x.to_id"""


async def release_out(db, x: s.Row) -> s.Row:
    def ref(id, number, sha):
        return {"revision_id": id, "number": number, "sha256": sha}

    return {
        k: x[k]
        for k in (
            "id",
            "agent",
            "kind",
            "reason",
            "running_on_old",
            "permission_changes",
            "budget_change",
        )
    } | {
        "at": x["created_at"],
        "from": ref(x["from_id"], x["a_number"], x["a_sha"]) if x["from_id"] else None,
        "to": ref(x["to_id"], x["b_number"], x["b_sha"]),
        "evaluation": x["evaluation_id"]
        and await one(db, EVALUATION + " where id=:i", i=x["evaluation_id"]),
    }


@router.get("/releases", response_model=m.ArchitectReleases)
async def releases(db: DB, agent: Slug | None = None):
    found = await rows(
        db,
        RELEASE + " where x.agent=coalesce(:a,x.agent) order by x.seq desc limit 500",
        a=agent,
    )
    return {
        "items": [await release_out(db, x) for x in found],
        "can_roll_back_to": await rows(
            db,
            """select agent,id revision_id,number from architect.revisions
        where status='retired' and agent=coalesce(:a,agent) order by agent,number desc""",
            a=agent,
        ),
    }


@router.post("/agents/{agent}/rollback", response_model=m.ArchitectRelease)
async def rollback(agent: Slug, body: m.ArchitectRollback, db: DB, once: Once):
    """No approval is needed: this version was in use before."""
    if once.cached:
        return once.cached
    await s.lock(db, agent)
    used = await s.active(db, agent)
    if used is None or used["id"] != body.expected_active_id:
        conflict("Another version is in use by now. Nothing was changed", "stale")
    to = await revision_row(db, body.to_revision_id)
    if to["agent"] != agent or to["status"] != "retired":
        conflict("Only a version that was in use before can be restored")
    if gone := await missing_tools(db, to):
        conflict(f"These tools no longer exist: {', '.join(gone)}", "incompatible")
    if await model_of(db, to["model_profile"]) is None:
        conflict("Its model profile no longer exists", "incompatible")
    x = await swap(
        db, used, to, "rollback", body.reason.strip(), await latest(db, to["id"])
    )
    row = await one(db, RELEASE + " where x.id=:i", i=x["id"])
    return await once.save(await release_out(db, row))
