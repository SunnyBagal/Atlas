"""Request and response bodies of /chief. They follow API_CONTRACTS.md v2.2."""

from datetime import date, datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import (
    AwareDatetime,
    BaseModel,
    Field,
    StringConstraints,
    model_validator,
)

from atlas.core.models import Handoff, Input, Run, Slug

# Bounded, so that date arithmetic can never overflow.
Day = Annotated[date, Field(ge=date(2000, 1, 1), le=date(2100, 12, 31))]
Title = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)
]
Text = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)
]
Long = Annotated[str, StringConstraints(max_length=20000)]
Minutes = Annotated[int, Field(ge=1, le=1440)]
Estimate = Annotated[int, Field(ge=1, le=10080)]
Capacity = Annotated[int, Field(ge=0, le=1440)]
Impact = Annotated[int, Field(ge=1, le=3)]
Status = Literal["active", "paused", "done", "dropped"]
TaskStatus = Literal["inbox", "open", "blocked", "done", "dropped"]


class Week(Input):
    mon: Capacity | None = None
    tue: Capacity | None = None
    wed: Capacity | None = None
    thu: Capacity | None = None
    fri: Capacity | None = None
    sat: Capacity | None = None
    sun: Capacity | None = None


class Availability(Input):
    version: int = 0
    weekly_minutes: Week = Week()
    day_start: Annotated[str, Field(pattern=r"^([01]\d|2[0-3]):[0-5]\d$")] | None = None
    buffer_percent: Annotated[int, Field(ge=0, le=50)] = 15


class DayMinutes(Input):
    minutes: Capacity | None


class DayAvailability(BaseModel):
    date: date
    minutes: int | None
    overridden: bool


class TodayAvailability(BaseModel):
    minutes: int | None
    overridden: bool
    weekly: Availability


class PlanReference(Input):
    title: Title
    ref: Annotated[str, StringConstraints(max_length=2000)]


class GoalInput(Input):
    title: Title
    why: Long = ""
    measure: Long = ""
    target_on: Day | None = None
    status: Status = "active"
    impact: Impact = 2
    evidence: list[PlanReference] = Field([], max_length=100)


class GoalPatch(Input):
    version: int
    title: Title | None = None
    why: Long | None = None
    measure: Long | None = None
    target_on: Day | None = None
    status: Status | None = None
    impact: Impact | None = None
    evidence: list[PlanReference] | None = Field(None, max_length=100)


class Goal(GoalInput):
    id: UUID
    version: int
    is_demo: bool


class ProjectInput(Input):
    title: Title
    goal_id: UUID | None = None
    status: Literal["active", "done", "dropped"] = "active"


class ProjectPatch(Input):
    version: int
    title: Title | None = None
    goal_id: UUID | None = None
    status: Literal["active", "done", "dropped"] | None = None


class Pause(Input):
    reason: Text
    revisit_on: Day | None = None


class Project(BaseModel):
    id: UUID
    version: int
    goal_id: UUID | None
    title: str
    status: Status
    paused_reason: str | None
    revisit_on: date | None
    open_tasks: int
    done_tasks: int
    is_demo: bool


class TaskSummary(BaseModel):
    id: UUID
    title: str
    status: TaskStatus
    finish_condition: str | None
    estimate_minutes: int | None
    due_on: date | None
    project_id: UUID | None
    pinned: bool
    private: bool
    is_demo: bool


class CommitmentInput(Input):
    title: Title
    start_at: AwareDatetime
    end_at: AwareDatetime
    private: bool = False
    note: Long = ""
    project_id: UUID | None = None

    @model_validator(mode="after")
    def ordered(self):
        if self.end_at <= self.start_at:
            raise ValueError("The end must be after the start")
        if not (2000 <= self.start_at.year and self.end_at.year <= 2100):
            raise ValueError("Use a year from 2000 to 2100")
        return self


class CommitmentPatch(Input):
    version: int
    title: Title | None = None
    start_at: AwareDatetime | None = None
    end_at: AwareDatetime | None = None
    private: bool | None = None
    note: Long | None = None
    project_id: UUID | None = None


class Commitment(BaseModel):
    id: UUID
    version: int
    title: str
    start_at: datetime
    end_at: datetime
    private: bool
    note: str
    project_id: UUID | None
    is_demo: bool


class Overlap(BaseModel):
    id: UUID
    title: str
    start_at: datetime
    end_at: datetime


class SavedCommitment(Commitment):
    conflicts: list[Overlap]


class PausedProject(Project):
    affected_commitments: list[Commitment]
    affected_tasks: list[TaskSummary]


class Capture(Input):
    text: Annotated[str, StringConstraints(min_length=1, max_length=20000)]


class Proposal(BaseModel):
    title: str
    project_id: UUID | None
    due_on: date | None
    due_ambiguous: bool
    due_text: str | None
    estimate_minutes: int | None
    confidence: Literal["high", "low"]
    duplicate_of: UUID | None


class Proposals(BaseModel):
    items: list[Proposal]


class Source(Input):
    agent: Slug
    kind: Annotated[str, StringConstraints(pattern=r"^[a-z_]{1,40}$")]
    external_id: Annotated[str, StringConstraints(min_length=1, max_length=300)]
    # A page of this app or a secure link. Never `javascript:` or another scheme.
    href: str | None = Field(None, max_length=2000, pattern=r"^(/([^/\\]|$)|https://)")


class TaskFields(Input):
    title: Title
    finish_condition: Text | None = None
    notes: Long = ""
    status: Literal["inbox", "open", "blocked", "dropped"] = "inbox"
    blocked_reason: Text | None = None
    project_id: UUID | None = None
    goal_id: UUID | None = None
    estimate_minutes: Estimate | None = None
    due_on: Day | None = None
    pinned: bool = False
    private: bool = False
    depends_on: list[UUID] = Field([], max_length=100)

    @model_validator(mode="after")
    def complete(self):
        if self.status == "open" and not self.finish_condition:
            raise ValueError("An open task needs a finish condition")
        if self.status == "blocked" and not self.blocked_reason:
            raise ValueError("A blocked task needs a reason")
        if self.status != "blocked":
            self.blocked_reason = None
        return self


class TaskInput(TaskFields):
    source: Source | None = None


class TaskPatch(Input):
    version: int
    title: Title | None = None
    finish_condition: Text | None = None
    notes: Long | None = None
    status: Literal["inbox", "open", "blocked", "dropped"] | None = None
    blocked_reason: Text | None = None
    project_id: UUID | None = None
    goal_id: UUID | None = None
    estimate_minutes: Estimate | None = None
    due_on: Day | None = None
    pinned: bool | None = None
    private: bool | None = None
    depends_on: list[UUID] | None = Field(None, max_length=100)


class Task(BaseModel):
    id: UUID
    version: int
    title: str
    finish_condition: str | None
    notes: str
    status: TaskStatus
    blocked_reason: str | None
    project_id: UUID | None
    goal_id: UUID | None
    estimate_minutes: int | None
    actual_minutes: int
    due_on: date | None
    pinned: bool
    private: bool
    depends_on: list[UUID]
    source: Source | None
    completed_at: datetime | None
    completion_evidence: str | None
    is_demo: bool


class Completion(Input):
    evidence: Text
    minutes: Minutes | None = None
    artifact_id: UUID | None = None


class Split(Input):
    titles: list[Title] = Field(min_length=2, max_length=20)


class Tasks(BaseModel):
    items: list[Task]


class TimeEntry(Input):
    minutes: Minutes
    on: Day


class Propose(Input):
    date: Day
    minutes: Capacity | None = None
    # `minutes` is time for work from now on. Only for today.
    from_now: bool = False


class BlockPatch(Input):
    id: UUID
    start_at: AwareDatetime | None = None
    minutes: Minutes | None = None
    locked: bool | None = None
    position: int | None = Field(None, ge=0, le=10000)


class PlanPatch(Input):
    version: int
    blocks: list[BlockPatch] = Field(max_length=1000)


class PlanBlock(BaseModel):
    id: UUID
    kind: Literal["task", "commitment", "break", "buffer"]
    task_id: UUID | None
    title: str
    start_at: datetime | None
    minutes: int
    locked: bool


class Components(BaseModel):
    pinned: bool
    impact: int
    urgency: int
    unblocks: int
    effort: int


class Outcome(BaseModel):
    task_id: UUID
    title: str
    finish_condition: str | None
    minutes: int
    why: str
    next_action: str
    components: Components


class Deferred(BaseModel):
    task_id: UUID
    title: str
    reason: str


class PlanConflict(BaseModel):
    kind: str
    text: str
    refs: list[UUID]


class Suggestion(BaseModel):
    to: Slug
    intent: str
    reason: str


class DiffItem(BaseModel):
    block_id: UUID
    task_id: UUID | None
    title: str


class Place(BaseModel):
    start_at: datetime | None
    minutes: int


class MovedItem(DiffItem):
    before: Place = Field(alias="from")
    to: Place


class Diff(BaseModel):
    base_plan_id: UUID
    added: list[DiffItem]
    removed: list[DiffItem]
    moved: list[MovedItem]
    kept_locked: list[DiffItem]


class Plan(BaseModel):
    id: UUID
    version: int
    date: date
    number: int
    status: Literal["proposed", "accepted", "superseded", "discarded"]
    capacity_minutes: int | None
    rough: bool
    buffer_minutes: int
    scheduled_minutes: int
    overbooked_minutes: int
    top_outcomes: list[Outcome]
    blocks: list[PlanBlock]
    deferred: list[Deferred]
    conflicts: list[PlanConflict]
    assumptions: list[str]
    suggested_handoffs: list[Suggestion]
    diff: Diff | None


class WeekDay(BaseModel):
    date: date
    capacity_minutes: int | None
    scheduled_minutes: int
    committed_minutes: int
    overbooked_minutes: int
    plan_id: UUID | None
    due: list[TaskSummary]


class WeekView(BaseModel):
    days: list[WeekDay]


class FollowUp(BaseModel):
    title: str
    due_on: date | None
    href: str
    agent: Slug


class Today(BaseModel):
    date: date
    availability: TodayAvailability
    plan: Plan | None
    proposed: Plan | None
    overdue: list[TaskSummary]
    due_today: list[TaskSummary]
    follow_ups: list[FollowUp]
    pending_handoffs: int
    first_run: bool


class ReviewStart(Input):
    week_start: Day


class ReviewFields(Input):
    achievement: Long | None = None
    improvement: Long | None = None
    stop_doing: Long | None = None
    notes: Long = ""


class ReviewPatch(Input):
    version: int
    achievement: Long | None = None
    improvement: Long | None = None
    stop_doing: Long | None = None
    notes: Long | None = None


class GoalFacts(BaseModel):
    goal_id: UUID
    title: str
    completed: int
    evidence: list[dict[str, str]]


class Facts(BaseModel):
    planned: int
    completed: int
    carried: int
    estimated_minutes: int
    actual_minutes: int
    commitments_met: int
    commitments_total: int
    by_goal: list[GoalFacts]


class WeeklyReview(ReviewFields):
    id: UUID
    version: int
    week_start: date
    status: Literal["draft", "final"]
    facts: Facts


class Choice(Input):
    title: Title
    pros: Long = ""
    cons: Long = ""


class DecisionInput(Input):
    title: Title
    context: Long = ""
    options: list[Choice] = Field([], max_length=50)
    choice: Text
    criteria: list[Title] = Field([], max_length=50)
    evidence: list[PlanReference] = Field([], max_length=100)
    reversibility: Literal["easy", "hard"]
    decided_on: Day | None = None
    revisit_on: Day | None = None


class DecisionPatch(Input):
    version: int
    title: Title | None = None
    context: Long | None = None
    options: list[Choice] | None = Field(None, max_length=50)
    choice: Text | None = None
    criteria: list[Title] | None = Field(None, max_length=50)
    evidence: list[PlanReference] | None = Field(None, max_length=100)
    reversibility: Literal["easy", "hard"] | None = None
    decided_on: Day | None = None
    revisit_on: Day | None = None


class Result(Input):
    outcome: Text


class DecisionRecord(BaseModel):
    id: UUID
    version: int
    title: str
    context: str
    options: list[Choice]
    choice: str
    criteria: list[str]
    evidence: list[PlanReference]
    reversibility: Literal["easy", "hard"]
    decided_on: date
    revisit_on: date | None
    outcome: str | None
    outcome_at: datetime | None
    is_demo: bool


class Card(Handoff):
    title: str
    run: Run | None
    href: str
    task_id: UUID | None


class HandoffTask(Input):
    title: Title
    finish_condition: Text
    due_on: Day | None = None


def merge(model: type[Input], old: dict[str, Any], patch: Input) -> dict[str, Any]:
    """The full record after a patch, checked by the same rules as a new one."""
    kept = {k: old[k] for k in model.model_fields if k in old}
    sent = patch.model_dump(exclude_unset=True, exclude={"version"})
    return model.model_validate(kept | sent).model_dump()
