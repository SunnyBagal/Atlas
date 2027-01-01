"""FOUNDRY API v3.1. Public responses never include storage-only fields."""

from datetime import date, datetime
from typing import Annotated, Literal, Self
from uuid import UUID, uuid4

from pydantic import BaseModel, Field, StringConstraints, model_validator

from atlas.core.models import Artifact, Input, Run, Slug

Title = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)
]
Text = Annotated[str, StringConstraints(max_length=16000)]
Line = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=3000)
]
Hours = Annotated[float, Field(ge=0, le=1_000_000, strict=True)]
WorkStatus = Literal["backlog", "ready", "doing", "review", "done", "cut"]
MilestoneStatus = Literal["planned", "active", "done", "dropped"]
ProductStatus = Literal["idea", "active", "paused", "shipped", "dropped"]
Decision = Literal["build", "reuse", "defer"]
FileStatus = Literal["indexed", "missing", "changed", "not_checked"]


class BuildVersion(Input):
    version: int = Field(ge=0, strict=True)


class BuildEstimate(Input):
    low_hours: Hours
    high_hours: Hours

    @model_validator(mode="after")
    def bounds(self) -> Self:
        if self.high_hours < self.low_hours:
            raise ValueError("Hours out of order")
        return self


class BuildMilestoneEstimate(BuildEstimate):
    assumptions: Text = ""


class BuildCriterionInput(Input):
    id: UUID = Field(default_factory=uuid4)
    text: Line
    kind: Literal["manual", "test"] = "test"


class BuildCriterion(BuildCriterionInput):
    state: Literal["open", "passed", "failed"]
    evidence_id: UUID | None


class BuildPath(Input):
    path: Annotated[str, StringConstraints(min_length=1, max_length=1024)]


class BuildFile(BaseModel):
    path: str
    state: FileStatus


class BuildPromptFile(BuildFile):
    sha256: str | None


class BuildPrompt(BaseModel):
    markdown: str
    files: list[BuildPromptFile]
    warnings: list[str]
    commit: str | None


class BuildTaskData(Input):
    product_id: UUID
    milestone_id: UUID | None = None
    title: Title
    detail: Text = ""
    kind: Literal["task", "risk", "debt", "blocker"] = "task"
    status: WorkStatus = "backlog"
    priority: int = Field(default=2, ge=1, le=3, strict=True)
    estimate: BuildEstimate | None = None
    depends_on: list[UUID] = Field(default_factory=list, max_length=500)
    component_ids: list[UUID] = Field(default_factory=list, max_length=500)
    notes: Text = ""


class BuildWorkInput(BuildTaskData):
    criteria: list[BuildCriterionInput] = Field(default_factory=list, max_length=200)
    files: list[BuildPath] = Field(default_factory=list, max_length=100)


class BuildWorkPatch(BuildVersion):
    milestone_id: UUID | None = None
    title: Title | None = None
    detail: Text | None = None
    kind: Literal["task", "risk", "debt", "blocker"] | None = None
    status: WorkStatus | None = None
    priority: int | None = None
    estimate: BuildEstimate | None = None
    depends_on: list[UUID] | None = None
    component_ids: list[UUID] | None = None
    notes: Text | None = None
    criteria: list[BuildCriterionInput] | None = None
    files: list[BuildPath] | None = None
    product_id: UUID | None = None


class BuildWork(BuildTaskData):
    id: UUID
    version: int
    criteria: list[BuildCriterion]
    files: list[BuildFile]


class BuildProductInput(Input):
    name: Title
    outcome: Text | None = None
    status: ProductStatus = "idea"


class BuildProductPatch(BuildVersion):
    name: Title | None = None
    outcome: Text | None = None
    status: ProductStatus | None = None
    active_milestone_id: UUID | None = None


class BuildCounts(BaseModel):
    open: int
    done: int
    blocked: int


class BuildProduct(BuildProductInput):
    id: UUID
    version: int
    active_milestone_id: UUID | None
    counts: BuildCounts
    next_items: list[BuildWork]
    is_demo: bool


class BuildBriefData(Input):
    problem: Text = ""
    audience: Text = ""
    workaround: Text = ""
    constraints: list[Line] = Field(default_factory=list, max_length=100)
    privacy: Text = ""
    platform: Text = ""
    measure: Text = ""
    budget_note: Text = ""
    time_note: Text = ""
    must: list[Line] = Field(default_factory=list, max_length=100)
    later: list[Line] = Field(default_factory=list, max_length=100)
    non_goals: list[Line] = Field(default_factory=list, max_length=100)
    assumptions: list[Line] = Field(default_factory=list, max_length=100)
    decision: Decision | None = None
    decision_reason: Text = ""
    locked: list[str] = Field(default_factory=list)

    @model_validator(mode="after")
    def locks(self) -> Self:
        if set(self.locked) - (set(BuildBriefData.model_fields) - {"locked"}):
            raise ValueError("Unknown field")
        return self


class BuildBriefWrite(BuildVersion, BuildBriefData):
    pass


class BuildQuestion(BaseModel):
    field: str
    question: str


class BuildConflict(BaseModel):
    kind: str
    text: str
    fields: list[str]


class BuildHistory(BaseModel):
    number: int
    changed: list[str]
    created_at: datetime


class BuildBrief(BuildBriefWrite):
    questions: list[BuildQuestion]
    conflicts: list[BuildConflict]
    versions: list[BuildHistory]


class BuildMilestoneInput(Input):
    title: Title
    kind: Literal["slice", "prototype", "mvp", "later"] = "slice"
    outcome: Text = ""
    stop_condition: Text = ""
    estimate: BuildMilestoneEstimate | None = None
    due_on: date | None = None
    hours_available: Hours | None = None
    status: MilestoneStatus = "planned"


class BuildMilestonePatch(BuildVersion):
    title: Title | None = None
    kind: Literal["slice", "prototype", "mvp", "later"] | None = None
    outcome: Text | None = None
    stop_condition: Text | None = None
    estimate: BuildMilestoneEstimate | None = None
    due_on: date | None = None
    hours_available: Hours | None = None
    status: MilestoneStatus | None = None


class BuildTotals(BaseModel):
    total: int
    done: int
    cut: int


class BuildMilestone(BuildMilestoneInput):
    id: UUID
    version: int
    fits: Literal["yes", "no", "unknown"]
    gap_hours: float | None
    items: BuildTotals


class BuildTarget(Input):
    hours: Hours | None = None


class BuildKeep(BaseModel):
    item_id: UUID
    reason: str


class BuildCut(BuildKeep):
    saves_hours: float | None
    must: bool


class BuildProposal(BaseModel):
    cuts: list[BuildCut]
    keeps: list[BuildKeep]
    hours_before: float | None
    hours_after: float | None


class BuildSelected(BuildVersion):
    id: UUID


class BuildApply(Input):
    items: list[BuildSelected] = Field(min_length=1, max_length=500)


class BuildPrevious(BuildSelected):
    previous_status: WorkStatus


class BuildApplied(BaseModel):
    items: list[BuildPrevious]


class BuildNode(Input):
    id: UUID
    name: Title
    kind: Literal["client", "service", "store", "external", "job"]
    purpose: Text = ""
    data_contract: Text = ""
    trust: Literal["owner", "app", "outside"]
    x: float
    y: float


class BuildEdge(Input):
    id: UUID
    source: UUID = Field(alias="from")
    to: UUID
    label: Text = ""
    data: Text = ""
    direction: Literal["one", "both"] = "one"


class BuildDiagram(BuildVersion):
    nodes: list[BuildNode] = Field(max_length=400)
    edges: list[BuildEdge] = Field(max_length=1000)


class BuildArchitecture(BuildDiagram):
    text: str
    warnings: list[str]
    unlinked_tasks: list[UUID]


class BuildOption(Input):
    name: Title
    pros: list[Line] = Field(default_factory=list)
    cons: list[Line] = Field(default_factory=list)
    effort: Text = ""
    reversible: bool | None = None


class BuildAdrInput(Input):
    product_id: UUID
    title: Title
    context: Text = ""
    options: list[BuildOption] = Field(default_factory=list, max_length=50)
    choice: Text | None = None
    reason: Text = ""
    status: Literal["proposed", "accepted"] = "proposed"
    supersedes: UUID | None = None
    revisit_when: Text = ""


class BuildAdrPatch(BuildVersion):
    title: Title | None = None
    context: Text | None = None
    options: list[BuildOption] | None = None
    choice: Text | None = None
    reason: Text | None = None
    status: Literal["proposed", "accepted"] | None = None
    revisit_when: Text | None = None


class BuildAdr(BaseModel):
    id: UUID
    product_id: UUID
    version: int
    number: int
    title: str
    context: str
    options: list[BuildOption]
    choice: str | None
    reason: str
    status: Literal["proposed", "accepted", "superseded"]
    supersedes: UUID | None
    revisit_when: str


class BuildEvidenceInput(Input):
    work_item_id: UUID
    criterion_ids: list[UUID] = Field(min_length=1, max_length=200)
    kind: Literal["test_output", "commit", "link", "owner"]
    title: Title
    text: str | None = Field(None, max_length=1_000_000)
    commit: str | None = Field(None, pattern=r"^[a-fA-F0-9]{7,40}$")
    url: str | None = Field(None, max_length=2048)
    result: Literal["passed", "failed"]


class BuildEvidence(BuildEvidenceInput):
    id: UUID
    attached_at: datetime
    known: bool | None
    truncated: bool


class BuildCheckInput(Input):
    id: UUID = Field(default_factory=uuid4)
    text: Line
    state: Literal["open", "ok", "not_ok"] = "open"


class BuildCheck(BuildCheckInput):
    source: Literal["owner", "evidence"]
    ref: UUID | None


class BuildReleaseInput(Input):
    name: Title
    milestone_id: UUID | None = None
    checklist: list[BuildCheckInput] = Field(default_factory=list, max_length=200)


class BuildReleasePatch(BuildVersion):
    name: Title | None = None
    checklist: list[BuildCheckInput] | None = Field(None, max_length=200)
    milestone_id: UUID | None = None


class BuildRelease(BaseModel):
    id: UUID
    version: int
    name: str
    milestone_id: UUID | None
    checklist: list[BuildCheck]
    ready: bool
    blockers: list[str]
    shipped_on: date | None


class BuildShare(Input):
    to: Literal["signal", "lens", "helm", "vector"]
    note: Text = ""


class BuildConnect(Input):
    product_id: UUID
    path: str = Field(min_length=1, max_length=4096)


class BuildSkipped(BaseModel):
    secret: int = 0
    ignored: int = 0
    binary: int = 0
    too_large: int = 0
    outside: int = 0


class BuildRepo(BaseModel):
    id: UUID
    product_id: UUID
    path: str
    head: str | None
    branch: str | None
    dirty: bool | None
    indexed_at: datetime | None
    stale: bool | None
    files: int
    skipped: BuildSkipped
    languages: dict[str, int]
    last_error: str | None


class BuildScan(BaseModel):
    repo: BuildRepo
    run: Run


class BuildIndexEntry(BaseModel):
    path: str
    language: str | None
    size: int
    sha256: str


class BuildLine(BaseModel):
    number: int
    text: str


class BuildFileView(BaseModel):
    path: str
    language: str | None
    sha256: str
    changed_since_index: bool
    start: int = Field(alias="from")
    to: int
    total_lines: int
    lines: list[BuildLine]


class BuildSuggest(Input):
    part: Literal["brief", "slices", "architecture", "alternatives"]


class BuildVote(Input):
    decision: Literal["accept", "reject"]


class BuildSuggestionItem(BaseModel):
    id: UUID
    after: dict
    reason: str
    decision: Literal["accept", "reject"] | None


class BuildSuggestion(BaseModel):
    id: UUID
    product_id: UUID
    part: str
    status: Literal["generating", "ready", "failed"]
    dropped: int = Field(ge=0)
    reason: str | None
    items: list[BuildSuggestionItem]
    provider: str | None
    model: str | None
    is_mock: bool
    created_at: datetime


class BuildGeneration(BaseModel):
    suggestion: BuildSuggestion
    run: Run


class BuildInboxItem(BaseModel):
    handoff_id: UUID
    sender: Slug = Field(alias="from")
    note: str
    artifacts: list[Artifact]


class BuildHandle(Input):
    """Choose an existing product or work item. Leave both out to put the handoff away."""

    product_id: UUID | None = None
    work_item_id: UUID | None = None

    @model_validator(mode="after")
    def single_destination(self) -> Self:
        if self.product_id and self.work_item_id:
            raise ValueError("Choose one destination for this handoff.")
        return self


class BuildHandled(BaseModel):
    handoff_id: UUID
    handled_at: datetime
    product_id: UUID | None
    work_item_id: UUID | None
