"""Shapes of the LOOM routes. Every name starts with Architect, so that no schema name collides."""

from datetime import datetime
from typing import Annotated, Any, Literal, Self
from uuid import UUID

from pydantic import BaseModel, Field, model_validator

from atlas.core.models import Input, Run, Slug, Usage

Name = Field(min_length=1, max_length=120)
Id = Field(min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_.:-]+$")
NodeType = Literal["start", "step", "check", "model", "tool", "handoff", "stop"]
Kind = Literal["function", "prompt", "assistant", "workflow"]
Need = Literal["fixed_rules", "language", "tools", "several_steps"]
Failure = Literal[
    "model_error",
    "tool_error",
    "timeout",
    "budget",
    "cancelled",
    "invalid_output",
    "other",
]
SpanKind = Literal["queue", "model", "tool", "local", "unknown"]
NODES, EDGES = 200, 600


class ArchitectPort(Input):
    name: str = Name
    type: str = Name


class ArchitectNode(Input):
    id: str = Id
    name: str = Name
    type: NodeType
    inputs: list[ArchitectPort] = Field([], max_length=20)
    outputs: list[ArchitectPort] = Field([], max_length=20)
    tool: str | None = Field(None, max_length=64)
    destination: str | None = Field(None, max_length=64)
    max_calls: int = Field(0, ge=0, le=100)
    timeout_s: int | None = Field(None, ge=1, le=3600)
    retries: int = Field(0, ge=0, le=5)

    @model_validator(mode="after")
    def ports(self) -> Self:
        for side in (self.inputs, self.outputs):
            if len({p.name for p in side}) < len(side):
                raise ValueError("Two ports on one side have the same name")
        return self


class ArchitectEnd(Input):
    node: str = Id
    port: str = Name


class ArchitectEdge(Input):
    id: str = Id
    source: ArchitectEnd = Field(alias="from")
    to: ArchitectEnd


class ArchitectGraph(Input):
    nodes: list[ArchitectNode] = Field(max_length=NODES)
    edges: list[ArchitectEdge] = Field(max_length=EDGES)
    max_calls: int = Field(0, ge=0, le=1000)
    agent: Slug | None = None


class ArchitectIssue(BaseModel):
    code: str
    text: str
    node_ids: list[str]
    edge_ids: list[str]


class ArchitectCalls(BaseModel):
    most: int


class ArchitectValidation(BaseModel):
    valid: bool
    issues: list[ArchitectIssue]
    order: list[str] | None
    calls: ArchitectCalls


class ArchitectFault(Input):
    node: str = Id
    kind: Literal["error", "timeout"]
    times: int = Field(1, ge=1, le=10)


class ArchitectSpan(BaseModel):
    id: str
    parent: str | None = None
    label: str
    kind: SpanKind
    start_ms: int
    end_ms: int | None
    state: Literal["done", "failed", "cancelled", "running", "lost", "unknown"]
    simulated: bool = False


class ArchitectRepeated(BaseModel):
    label: str
    count: int


class ArchitectWhatIf(BaseModel):
    wall_ms: int
    saved_ms: int
    saved_percent: float
    text: str


class ArchitectTask(Input):
    text: str = Field("", max_length=2000)
    needs: list[Need] = Field(min_length=1)


class ArchitectOption(Input):
    kind: Kind
    model_calls: int = Field(ge=0, le=1000)
    steps: int = Field(ge=0, le=1000)
    maintenance_hours: float | None = Field(None, ge=0, le=10000)


class ArchitectCompare(Input):
    task: ArchitectTask
    options: list[ArchitectOption] = Field(min_length=1, max_length=4)

    @model_validator(mode="after")
    def once(self) -> Self:
        if len({o.kind for o in self.options}) < len(self.options):
            raise ValueError("Each kind of option can be given once")
        return self


class ArchitectRow(BaseModel):
    kind: Kind
    meets: bool
    missing: list[Need]
    model_calls: int
    steps: int
    maintenance_hours: float | None
    cost_usd: float | None


class ArchitectComparison(BaseModel):
    rows: list[ArchitectRow]
    simplest: Kind | None
    why: str


class ArchitectPiece(BaseModel):
    kind: Literal["same", "old", "new"]
    text: str


class ArchitectBudget(Input):
    """Upper limits are fixed here. No stored setup and no prompt can raise them."""

    max_calls: int = Field(ge=1, le=20)
    max_tokens: int = Field(ge=256, le=65536)
    timeout_s: int = Field(ge=10, le=600)


LIMITS = ArchitectBudget(max_calls=20, max_tokens=65536, timeout_s=600)
Profile = Literal["fast", "balanced", "reasoning", "local", "judge"]
Verdict = Literal["pass", "blocked", "inconclusive"]
Long = Field("", max_length=8000)
Note = Field("", max_length=2000)


# Registry
class ArchitectRef(BaseModel):
    revision_id: UUID
    number: int
    sha256: str


class ArchitectTool(BaseModel):
    name: str
    description: str
    access: Literal["read", "write"]
    requires_approval: bool
    enabled: bool


class ArchitectReason(BaseModel):
    """A gap of a manifest. `text` is a sentence for the owner."""

    kind: str
    text: str


class ArchitectReach(BaseModel):
    prompt: list[str]
    tools: list[str]
    model_profile: list[str]
    budget: list[str]


class ArchitectManifest(BaseModel):
    agent: Slug
    title: str
    status: Literal["active", "planned"]
    purpose: str
    active: ArchitectRef | None
    prompt_version: int | None
    model_profile: str
    tools: list[ArchitectTool]
    budget: ArchitectBudget
    budget_limits: ArchitectBudget
    effective_max_calls: int
    applies_to: ArchitectReach
    jobs: list[str]
    contexts: list[str]
    sends_to: list[Slug]
    gaps: list[ArchitectReason]
    runs_30d: int
    failed_30d: int
    mock_30d: int
    failed_steps_30d: int


class ArchitectManifests(BaseModel):
    items: list[ArchitectManifest]


# Workflows
class ArchitectWorkflowInput(Input):
    """Either `copy_of` alone, or a plan with a title."""

    copy_of: UUID | None = None
    agent: Slug | None = None
    title: str = Field("", max_length=200)
    purpose: str = Note
    kind: Kind = "workflow"
    nodes: list[ArchitectNode] = Field([], max_length=NODES)
    edges: list[ArchitectEdge] = Field([], max_length=EDGES)
    max_calls: int = Field(5, ge=0, le=1000)

    @model_validator(mode="after")
    def one_way(self) -> Self:
        if self.copy_of:
            if self.model_fields_set != {"copy_of"}:
                raise ValueError("A copy takes no other field")
        elif not self.title.strip():
            raise ValueError("A title is needed")
        return self


class ArchitectWorkflowPatch(Input):
    version: int
    agent: Slug | None = None
    title: str = Field("", max_length=200)
    purpose: str = Note
    kind: Kind = "workflow"
    nodes: list[ArchitectNode] = Field([], max_length=NODES)
    edges: list[ArchitectEdge] = Field([], max_length=EDGES)
    max_calls: int = Field(5, ge=0, le=1000)

    @model_validator(mode="after")
    def titled(self) -> Self:
        if "title" in self.model_fields_set and not self.title.strip():
            raise ValueError("A title is needed")
        return self


class ArchitectWorkflow(BaseModel):
    id: UUID
    version: int
    agent: Slug | None
    title: str
    purpose: str
    kind: Kind
    source: Literal["code", "owner"]
    nodes: list[ArchitectNode]
    edges: list[ArchitectEdge]
    max_calls: int
    issues: list[ArchitectIssue]
    is_demo: bool


class ArchitectSimulate(Input):
    fail: list[ArchitectFault] = Field([], max_length=NODES)
    clock: datetime

    @model_validator(mode="after")
    def once(self) -> Self:
        if len({f.node for f in self.fail}) < len(self.fail):
            raise ValueError("Each step can fail in one way")
        return self


# Traces
class ArchitectTimes(BaseModel):
    queue: int | None
    model: int | None
    tool: int | None
    local: int | None
    unknown: int | None


class ArchitectLabelInput(Input):
    run_id: UUID
    failure: Failure
    note: str = Note


class ArchitectLabel(BaseModel):
    id: UUID
    run_id: UUID
    failure: Failure
    note: str


class ArchitectRun(BaseModel):
    """A run without its title and its result, because those hold the owner's text."""

    id: UUID
    agent: Slug
    kind: str
    label: str
    status: str
    created_at: datetime
    started_at: datetime | None
    finished_at: datetime | None
    duration_ms: int | None
    provider: str | None
    model: str | None
    is_mock: bool
    usage: Usage
    error_code: str | None
    parent_run_id: UUID | None


class ArchitectAnalysis(BaseModel):
    spans: list[ArchitectSpan]
    wall_ms: int | None
    by_kind: ArchitectTimes
    critical_path: list[str]
    overlaps: bool
    missing: list[str]
    repeated: list[ArchitectRepeated]
    failure: Failure | None


class ArchitectTrace(ArchitectAnalysis):
    run: ArchitectRun
    revision_id: UUID | None
    revision_number: int | None
    label: ArchitectLabel | None


class ArchitectSimulation(ArchitectAnalysis):
    run: None = None
    clock: datetime
    outcome: Literal["finished", "failed", "limit"]
    calls: int
    text: str


class ArchitectTraceRow(BaseModel):
    run: ArchitectRun
    revision_number: int | None
    wall_ms: int | None
    failure: Failure | None
    label: ArchitectLabel | None
    spans: int
    missing: list[str]


class ArchitectRemove(Input):
    remove: list[str] = Field(min_length=1, max_length=500)


# Revisions
class ArchitectRevisionInput(Input):
    agent: Slug
    from_id: UUID


class ArchitectRevisionPatch(Input):
    expected_sha256: str
    prompt: str | None = Field(None, min_length=1, max_length=20000)
    model_profile: Profile | None = None
    budget: ArchitectBudget | None = None
    tools: list[Annotated[str, Field(max_length=64)]] | None = Field(
        None, max_length=100
    )
    note: str | None = Field(None, max_length=2000)

    @model_validator(mode="after")
    def given(self) -> Self:
        for name in self.model_fields_set:
            if getattr(self, name) is None:
                raise ValueError(f"{name} cannot be null")
        if self.prompt is not None and not self.prompt.strip():
            raise ValueError("The prompt is empty")
        return self


class ArchitectPermission(BaseModel):
    kind: Literal["added", "removed"]
    tool: str
    text: str


class ArchitectChange(BaseModel):
    field: str
    old: str | int
    new: str | int


class ArchitectBlocker(BaseModel):
    code: str
    text: str


class ArchitectEvaluation(BaseModel):
    verdict: Verdict
    kind: Literal["comparison", "owner_report"]
    covers_revision: bool
    title: str
    reasons: list[str]
    comparison_id: UUID | None
    report_artifact_id: UUID | None
    linked_at: datetime


class ArchitectRevision(BaseModel):
    id: UUID
    agent: Slug
    number: int
    parent_id: UUID | None
    status: Literal["draft", "evaluated", "awaiting_approval", "active", "retired"]
    prompt: str
    model_profile: str
    budget: ArchitectBudget
    tools: list[str]
    note: str
    sha256: str
    created_by: Literal["seed", "owner", "model"]
    created_at: datetime
    activated_at: datetime | None
    permission_changes: list[ArchitectPermission]
    budget_change: list[ArchitectChange]
    evaluation: ArchitectEvaluation | None
    blockers: list[ArchitectBlocker]
    approval_id: UUID | None


class ArchitectDiff(BaseModel):
    prompt: list[ArchitectPiece]
    settings: list[ArchitectChange]
    permission_changes: list[ArchitectPermission]
    budget_change: list[ArchitectChange]


class ArchitectCandidate(BaseModel):
    comparison_id: UUID
    title: str
    verdict: Verdict
    covers_revision: bool
    created_at: datetime


class ArchitectEvaluations(BaseModel):
    items: list[ArchitectCandidate]
    linked: list[ArchitectEvaluation]


class ArchitectEvaluate(Input):
    comparison_id: UUID | None = None
    report_artifact_id: UUID | None = None
    verdict: Verdict | None = None

    @model_validator(mode="after")
    def one_source(self) -> Self:
        if (self.comparison_id is None) == (self.report_artifact_id is None):
            raise ValueError("Name a comparison or a report")
        if (self.report_artifact_id is None) != (self.verdict is None):
            raise ValueError("The verdict belongs to your own report only")
        return self


class ArchitectRequest(Input):
    without_evaluation_reason: str = Note


# Releases
class ArchitectRollback(Input):
    to_revision_id: UUID
    expected_active_id: UUID
    reason: str = Field(min_length=1, max_length=2000, pattern=r"\S")


class ArchitectRelease(BaseModel):
    id: UUID
    agent: Slug
    source: ArchitectRef | None = Field(alias="from")
    to: ArchitectRef
    kind: Literal["promotion", "rollback"]
    at: datetime
    reason: str
    evaluation: ArchitectEvaluation | None
    running_on_old: int
    permission_changes: list[ArchitectPermission]
    budget_change: list[ArchitectChange]


class ArchitectEarlier(BaseModel):
    agent: Slug
    revision_id: UUID
    number: int


class ArchitectReleases(BaseModel):
    items: list[ArchitectRelease]
    can_roll_back_to: list[ArchitectEarlier]


# Proposals
Case = Literal["open", "tested", "accepted", "rejected"]


class ArchitectProposalFields(Input):
    failure_run_ids: list[UUID] = Field([], max_length=50)
    diagnosis: str = Long
    change: str = Long
    prediction: str = Long
    competing_explanation: str = Long
    regression_cases: list[str] = Field([], max_length=50)
    evaluation_plan: str = Long
    rollback: str = Long
    revision_id: UUID | None = None
    result: str | None = Field(None, max_length=8000)

    @model_validator(mode="after")
    def filled(self) -> Self:
        if "diagnosis" in self.model_fields_set and not self.diagnosis.strip():
            raise ValueError("Write what goes wrong")
        if any(not c.strip() or len(c) > 1000 for c in self.regression_cases):
            raise ValueError("A case is empty or too long")
        return self


class ArchitectProposalInput(ArchitectProposalFields):
    agent: Slug
    diagnosis: str = Field(min_length=1, max_length=8000)


class ArchitectProposalPatch(ArchitectProposalFields):
    version: int
    status: Case = "open"
    decision: Literal["change", "keep"] | None = None


class ArchitectProposal(BaseModel):
    id: UUID
    version: int
    agent: Slug
    failure_run_ids: list[UUID]
    diagnosis: str
    change: str
    prediction: str
    competing_explanation: str
    regression_cases: list[str]
    evaluation_plan: str
    rollback: str
    revision_id: UUID | None
    status: Case
    result: str | None
    decision: Literal["change", "keep"] | None
    note: str | None
    created_at: datetime


class ArchitectAfter(BaseModel):
    field: str
    value: Any


class ArchitectIdea(BaseModel):
    id: UUID
    after: ArchitectAfter
    reason: str
    decision: Literal["accept", "reject"] | None


class ArchitectSuggestion(BaseModel):
    id: UUID
    proposal_id: UUID
    status: Literal["generating", "ready", "failed"]
    provider: str | None
    model: str | None
    is_mock: bool
    dropped: int
    reason: str | None
    items: list[ArchitectIdea]
    created_at: datetime


class ArchitectGeneration(BaseModel):
    suggestion: ArchitectSuggestion
    run: Run


class ArchitectVote(Input):
    decision: Literal["accept", "reject"]
