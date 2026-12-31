"""Goals, projects, tasks, capture and commitments."""

from datetime import date
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query

from atlas.core.auth import Once
from atlas.core.db import DB, Page, conflict, execute, first, now, one, rows
from atlas.core.jobs import audit
from atlas.core.models import ListPage
from atlas.core.records import read_artifact

from . import capture
from .models import (
    Capture,
    Commitment,
    CommitmentInput,
    CommitmentPatch,
    Completion,
    Day,
    Goal,
    GoalInput,
    GoalPatch,
    Pause,
    PausedProject,
    Project,
    ProjectInput,
    ProjectPatch,
    Proposals,
    SavedCommitment,
    Split,
    Task,
    TaskFields,
    TaskInput,
    TaskPatch,
    Tasks,
    TaskStatus,
    TimeEntry,
)
from .planner import bounds
from .store import (
    LIVE,
    SUMMARY,
    TASK,
    get_task,
    insert,
    lock,
    named,
    revised,
    today,
    update,
    zone,
)

router = APIRouter()
GOAL = ",".join(Goal.model_fields)
COMMITMENT = ",".join(Commitment.model_fields)
PROJECT = """p.id,p.version,p.goal_id,p.title,p.status,p.paused_reason,p.revisit_on,p.is_demo,
    coalesce(n.open_tasks,0) open_tasks,coalesce(n.done_tasks,0) done_tasks from chief.projects p left join
    (select project_id,count(*) filter(where status in ('inbox','open','blocked')) open_tasks,
      count(*) filter(where status='done') done_tasks from chief.tasks group by 1) n on n.project_id=p.id"""


@router.get("/goals", response_model=ListPage[Goal])
async def goals(db: DB, page: Page):
    return await page.query(
        db,
        f"select {GOAL} from chief.goals order by array_position(array['active','paused','done','dropped'],status),impact desc,created_at,id",
    )


async def get_goal(db, id):
    return await one(db, f"select {GOAL} from chief.goals where id=:id", id=id)


@router.post("/goals", response_model=Goal)
async def add_goal(body: GoalInput, db: DB):
    id = await insert(db, "goals", body.model_dump())
    await audit(db, "created", "goal", id, f'Goal "{body.title}" added')
    return await get_goal(db, id)


@router.patch("/goals/{id}", response_model=Goal)
async def edit_goal(id: UUID, body: GoalPatch, db: DB):
    old = await lock(db, "goals", id, body.version)
    data = revised(GoalInput, old, body)
    await update(db, "goals", id, data)
    await audit(
        db, "updated", "goal", id, f'Goal "{data["title"]}" updated: {data["status"]}'
    )
    return await get_goal(db, id)


@router.get("/projects", response_model=ListPage[Project])
async def projects(db: DB, page: Page):
    return await page.query(
        db,
        f"select {PROJECT} order by array_position(array['active','paused','done','dropped'],p.status),p.created_at,p.id",
    )


async def get_project(db, id):
    return await one(db, f"select {PROJECT} where p.id=:id", id=id)


@router.post("/projects", response_model=Project)
async def add_project(body: ProjectInput, db: DB):
    id = await insert(db, "projects", body.model_dump())
    await audit(db, "created", "project", id, f'Project "{body.title}" added')
    return await get_project(db, id)


@router.patch("/projects/{id}", response_model=Project)
async def edit_project(id: UUID, body: ProjectPatch, db: DB):
    old = await lock(db, "projects", id, body.version)
    paused = old["status"] == "paused"
    if paused and "status" not in body.model_fields_set:
        # A paused project keeps its state while its title or goal changes.
        data = revised(ProjectInput, old | {"status": "active"}, body)
        data.pop("status")
    else:
        data = revised(ProjectInput, old, body)
        data |= {"paused_reason": None, "revisit_on": None}
    await update(db, "projects", id, data)
    await audit(db, "updated", "project", id, f'Project "{data["title"]}" updated')
    return await get_project(db, id)


@router.post("/projects/{id}/pause", response_model=PausedProject)
async def pause(id: UUID, body: Pause, db: DB):
    old = await lock(db, "projects", id)
    if old["status"] != "active":
        conflict("Only an active project can be paused")
    await update(
        db,
        "projects",
        id,
        {
            "status": "paused",
            "paused_reason": body.reason,
            "revisit_on": body.revisit_on,
        },
    )
    await audit(db, "paused", "project", id, f'Project "{old["title"]}" paused')
    return await get_project(db, id) | {
        "affected_commitments": await rows(
            db,
            f"select {COMMITMENT} from chief.commitments where project_id=:id and end_at>now() order by start_at,id",
            id=id,
        ),
        "affected_tasks": await rows(
            db,
            f"select {SUMMARY} from chief.tasks t where project_id=:id and due_on is not null and status in {LIVE} order by due_on,id",
            id=id,
        ),
    }


@router.post("/projects/{id}/resume", response_model=Project)
async def resume(id: UUID, db: DB):
    old = await lock(db, "projects", id)
    if old["status"] != "paused":
        conflict("Project is not paused")
    await update(
        db,
        "projects",
        id,
        {"status": "active", "paused_reason": None, "revisit_on": None},
    )
    await audit(db, "resumed", "project", id, f'Project "{old["title"]}" resumed')
    return await get_project(db, id)


@router.post("/capture", response_model=Proposals)
async def propose_items(body: Capture, db: DB):
    """Proposals only. Nothing is saved until the owner posts a task."""
    known = await rows(
        db, "select id::text,title from chief.projects where status='active'"
    )
    # Live tasks first, so a repeated line points at the one still to do.
    tasks = await rows(
        db,
        "select id::text,title from chief.tasks where status<>'dropped' order by status='done',created_at,id",
    )
    return {
        "items": capture.parse(
            body.text,
            await today(db),
            [capture.Known(**p) for p in known],
            [capture.Known(**t) for t in tasks],
        )
    }


@router.get("/tasks", response_model=ListPage[Task])
async def tasks(
    db: DB,
    page: Page,
    status: TaskStatus | None = None,
    project_id: UUID | None = None,
    due_before: Day | None = None,
    q: str = Query("", max_length=200),
):
    return await page.query(
        db,
        f"""select {TASK} from chief.tasks t where status=coalesce(:s,status)
    and (cast(:p as uuid) is null or project_id=:p) and (cast(:d as date) is null or due_on<:d)
    and strpos(lower(title||' '||notes),lower(:q))>0 order by pinned desc,due_on nulls last,created_at,id""",
        s=status,
        p=project_id,
        d=due_before,
        q=q,
    )


async def serial(db) -> None:
    """One dependency change at a time. Take this before any task row lock."""
    await execute(db, "select pg_advisory_xact_lock(hashtext('chief.dependencies'))")


async def depend(db, id, wanted: list[UUID]) -> None:
    """Replace the dependencies of a task. The lock stops two edits making a cycle."""
    await serial(db)
    await execute(db, "delete from chief.task_dependencies where task_id=:id", id=id)
    if not wanted:
        return
    if id in wanted:
        conflict("A task cannot wait for itself", "dependency_cycle")
    await execute(
        db,
        "insert into chief.task_dependencies(task_id,depends_on_id) select :id,unnest(cast(:ids as uuid[]))",
        id=id,
        ids=sorted(set(wanted)),
    )
    if await first(
        db,
        """with recursive up as (select depends_on_id id from chief.task_dependencies where task_id=:id
      union select d.depends_on_id from chief.task_dependencies d join up on up.id=d.task_id)
      select id from up where id=:id""",
        id=id,
    ):
        conflict("These tasks would wait for each other", "dependency_cycle")


@router.post("/tasks", response_model=Task)
async def add_task(body: TaskInput, db: DB, once: Once):
    if once.cached:
        return once.cached
    if body.source and body.source.kind == "handoff":
        raise HTTPException(422, "Make this task from the accepted handoff")
    source = body.source.model_dump() if body.source else None
    data = body.model_dump(exclude={"source"})
    return await once.save(await create(db, data, source))


async def create(db, data: dict[str, Any], source=None, at=None) -> dict[str, Any]:
    depends = data.pop("depends_on", [])
    if source:
        data |= {f"source_{k}": v for k, v in source.items()} | {
            "source_at": at or now()
        }
    id = await insert(
        db,
        "tasks",
        data,
        "on conflict(workspace_id,source_agent,source_kind,source_external_id) do nothing",
    )
    if id is None:
        assert source
        return await one(
            db,
            f"select {TASK} from chief.tasks t where source_agent=:agent and source_kind=:kind and source_external_id=:external_id",
            **{k: source[k] for k in ("agent", "kind", "external_id")},
        )
    await depend(db, id, depends)
    await audit(db, "created", "task", id, f"{named('task', data)} added")
    return await get_task(db, id)


@router.get("/tasks/{id}", response_model=Task)
async def task(id: UUID, db: DB):
    return await get_task(db, id)


@router.patch("/tasks/{id}", response_model=Task)
async def edit_task(id: UUID, body: TaskPatch, db: DB):
    sent = body.model_fields_set
    if "depends_on" in sent:
        await serial(db)
    row = await lock(db, "tasks", id, body.version)
    old = await get_task(db, id)
    done = old["status"] == "done"
    if done and "status" in sent:
        conflict("Reopen this task to change its status")
    # A finished task keeps its status, but its notes or estimate may be corrected.
    data = revised(TaskFields, old | ({"status": "dropped"} if done else {}), body)
    if done:
        data.pop("status")
    depends = data.pop("depends_on")
    await update(db, "tasks", id, data)
    if "depends_on" in sent:
        await depend(db, id, depends)
    hidden = {
        "title": data["title"],
        "private": data["private"] or row["private"],
    }
    await audit(db, "updated", "task", id, f"{named('task', hidden)} updated")
    return await get_task(db, id)


@router.delete("/tasks/{id}", status_code=204)
async def delete_task(id: UUID, db: DB):
    old = await lock(db, "tasks", id)
    await execute(db, "delete from chief.tasks where id=:id", id=id)
    await audit(db, "deleted", "task", id, f"{named('task', old)} deleted")


async def log(db, id, minutes: int, day: date) -> None:
    await execute(
        db,
        "insert into chief.time_entries(task_id,minutes,day) values(:id,:m,:d)",
        id=id,
        m=minutes,
        d=day,
    )


@router.post("/tasks/{id}/complete", response_model=Task)
async def complete(id: UUID, body: Completion, db: DB):
    old = await lock(db, "tasks", id)
    if old["status"] in ("done", "dropped"):
        conflict(f"Task is already {old['status']}")
    if body.artifact_id:
        # 403 unless HELM owns the artifact or accepted a handoff that holds it.
        await read_artifact(db, body.artifact_id, "helm")
    await update(
        db,
        "tasks",
        id,
        {
            "status": "done",
            "blocked_reason": None,
            "completed_at": now(),
            "completion_evidence": body.evidence,
            "completion_artifact_id": body.artifact_id,
        },
    )
    if body.minutes:
        await log(db, id, body.minutes, await today(db))
    await audit(db, "completed", "task", id, f"{named('task', old)} completed")
    return await get_task(db, id)


@router.post("/tasks/{id}/reopen", response_model=Task)
async def reopen(id: UUID, db: DB):
    old = await lock(db, "tasks", id)
    if old["status"] not in ("done", "dropped"):
        conflict("Task is not closed")
    await update(
        db,
        "tasks",
        id,
        {
            "status": "open" if old["finish_condition"] else "inbox",
            "completed_at": None,
            "completion_evidence": None,
            "completion_artifact_id": None,
        },
    )
    await audit(db, "reopened", "task", id, f"{named('task', old)} reopened")
    return await get_task(db, id)


@router.post("/tasks/{id}/split", response_model=Tasks)
async def split(id: UUID, body: Split, db: DB):
    await serial(db)
    old = await lock(db, "tasks", id)
    if old["status"] in ("done", "dropped"):
        conflict(f"Task is already {old['status']}")
    before = (await get_task(db, id))["depends_on"]
    waiting = await rows(
        db,
        "select task_id from chief.task_dependencies where depends_on_id=:id",
        id=id,
    )
    shared = {
        k: old[k] for k in ("project_id", "goal_id", "due_on", "private", "is_demo")
    }
    items = [
        await create(db, shared | {"title": t, "depends_on": before})
        for t in body.titles
    ]
    ids = [i["id"] for i in items]
    # Parts cannot form a cycle: nothing waited for them before this moment.
    await execute(
        db,
        """insert into chief.task_dependencies(task_id,depends_on_id)
      select w,n from unnest(cast(:w as uuid[])) w,unnest(cast(:n as uuid[])) n""",
        w=[w["task_id"] for w in waiting],
        n=ids,
    )
    await execute(
        db,
        "delete from chief.task_dependencies where depends_on_id=:id or task_id=:id",
        id=id,
    )
    await execute(
        db,
        "update chief.tasks set version=version+1 where id=any(:w)",
        w=[w["task_id"] for w in waiting],
    )
    await update(db, "tasks", id, {"status": "dropped", "blocked_reason": None})
    await audit(
        db, "split", "task", id, f"{named('task', old)} split into {len(items)} tasks"
    )
    return {"items": items}


@router.post("/tasks/{id}/time", response_model=Task)
async def add_time(id: UUID, body: TimeEntry, db: DB):
    old = await lock(db, "tasks", id)
    await log(db, id, body.minutes, body.on)
    await audit(
        db, "logged", "task", id, f"{named('task', old)}: {body.minutes} minutes logged"
    )
    return await get_task(db, id)


@router.get("/commitments", response_model=ListPage[Commitment])
async def commitments(
    db: DB,
    page: Page,
    start: Annotated[Day | None, Query(alias="from")] = None,
    end: Annotated[Day | None, Query(alias="to")] = None,
):
    """Both dates are included and are days in the owner's time zone."""
    tz = await zone(db)
    return await page.query(
        db,
        f"""select {COMMITMENT} from chief.commitments where (cast(:a as timestamptz) is null or end_at>:a)
    and (cast(:b as timestamptz) is null or start_at<:b) order by start_at,id""",
        a=bounds(start, tz)[0] if start else None,
        b=bounds(end, tz)[1] if end else None,
    )


async def saved(db, id):
    item = await one(
        db, f"select {COMMITMENT} from chief.commitments where id=:id", id=id
    )
    return item | {
        "conflicts": await rows(
            db,
            "select id,title,start_at,end_at from chief.commitments where id<>:id and start_at<:b and end_at>:a order by start_at,id",
            id=id,
            a=item["start_at"],
            b=item["end_at"],
        )
    }


@router.post("/commitments", response_model=SavedCommitment)
async def add_commitment(body: CommitmentInput, db: DB):
    data = body.model_dump()
    id = await insert(db, "commitments", data)
    await audit(db, "created", "commitment", id, f"{named('commitment', data)} added")
    return await saved(db, id)


@router.patch("/commitments/{id}", response_model=SavedCommitment)
async def edit_commitment(id: UUID, body: CommitmentPatch, db: DB):
    old = await lock(db, "commitments", id, body.version)
    data = revised(CommitmentInput, old, body)
    await update(db, "commitments", id, data)
    hidden = {"title": data["title"], "private": data["private"] or old["private"]}
    await audit(
        db, "updated", "commitment", id, f"{named('commitment', hidden)} updated"
    )
    return await saved(db, id)


@router.delete("/commitments/{id}", status_code=204)
async def delete_commitment(id: UUID, db: DB):
    old = await lock(db, "commitments", id)
    await execute(db, "delete from chief.commitments where id=:id", id=id)
    await audit(db, "deleted", "commitment", id, f"{named('commitment', old)} deleted")


async def due_between(db, start: date | None, end: date) -> list[dict[str, Any]]:
    return await rows(
        db,
        f"""select {SUMMARY} from chief.tasks t where status in {LIVE} and due_on<=:b
    and (cast(:a as date) is null or due_on>=:a) order by due_on,pinned desc,created_at,id""",
        a=start,
        b=end,
    )
