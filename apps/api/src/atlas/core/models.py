from datetime import date as CalendarDate
from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class ListPage[T](BaseModel):
    items: list[T]
    next_cursor: str | None = None


Slug = Literal[
    "helm", "forge", "prism", "vector", "signal", "foundry", "radar", "lens", "loom"
]


class Flags(Input):
    lens: bool = False


class Preferences(Input):
    version: int = 1
    time_zone: str = "Asia/Kolkata"
    theme: Literal["system", "light", "dark"] = "dark"
    retention_days: int = Field(90, ge=1, le=3650)
    daily_token_budget: int = Field(50000, ge=0)
    max_calls_per_run: int = Field(3, ge=1, le=20)
    blood_flags: Flags = Flags()


class Profile(Input):
    unconfigured: bool = False
    version: int
    profile: str | None = None
    provider: Literal["mock", "ollama", "openai_compatible", "anthropic"]
    model: str = Field(min_length=1, max_length=256)
    temperature: float | None = Field(None, ge=0, le=2)
    max_tokens: int | None = Field(None, ge=1, le=32768)


class Tool(Input):
    name: str
    description: str
    access: Literal["read", "write"] = "read"
    requires_approval: bool = False


class Agent(Input):
    slug: Slug
    name: str
    title: str
    accent: str
    status: Literal["active", "planned"]
    description: str
    tools: list[Tool]
    model_profile: str = "balanced"
    prompt: dict
    budget: dict[str, int]


class Usage(BaseModel):
    calls: int = 0
    input_tokens: int = 0
    output_tokens: int = 0
    cost_usd: float | None = None


class Finding(Input):
    text: str
    evidence_ids: list[str]


class Evidence(Input):
    id: str
    kind: str
    label: str
    ref: str
    quote: str | None = None


class Action(Input):
    title: str
    approval_id: UUID | None = None


class RunResult(Input):
    summary: str = Field(min_length=1)
    findings: list[Finding] = []
    evidence: list[Evidence] = []
    assumptions: list[str] = []
    uncertainties: list[str] = []
    proposed_actions: list[Action] = []
    handoffs: list[str] = []
    artifact_ids: list[str] = []


class Run(BaseModel):
    id: UUID
    agent: Slug
    kind: str
    title: str
    status: Literal[
        "queued", "running", "awaiting_approval", "succeeded", "failed", "cancelled"
    ]
    created_at: datetime
    started_at: datetime | None
    finished_at: datetime | None
    duration_ms: int | None
    provider: str | None
    model: str | None
    is_mock: bool
    prompt_version: int | None
    usage: Usage
    error: dict[str, str] | None
    parent_run_id: UUID | None
    result: RunResult | None
    # The setup this run keeps to its end, and the computed kind of a failure.
    revision_id: UUID | None = None
    failure: str | None = None


class Message(BaseModel):
    id: UUID
    role: Literal["user", "assistant"]
    content: str
    run_id: UUID
    created_at: datetime


class Turn(BaseModel):
    message: Message
    run: Run


class Artifact(BaseModel):
    id: UUID
    agent: Slug
    kind: str
    title: str
    mime: str
    size: int
    sha256: str
    is_demo: bool
    created_at: datetime
    run_id: UUID | None


class MemoryInput(Input):
    kind: Literal["episodic", "semantic", "procedural", "preference", "project"]
    subject: str = Field(min_length=1)
    claim: str = Field(min_length=1)
    source: str = "owner"
    status: Literal["confirmed", "inferred", "disputed"] = "confirmed"
    sensitivity: Literal["normal", "private"] = "normal"
    allowed_agents: list[Slug] = []
    valid_from: datetime | None = None
    valid_to: datetime | None = None
    project_id: UUID | None = None
    conflicts_with_id: UUID | None = None


class Memory(MemoryInput):
    id: UUID
    version: int
    last_reviewed_at: datetime | None
    created_at: datetime


class Transfer(Input):
    to: Slug
    intent: str
    artifact_ids: list[UUID] = Field(min_length=1)
    note: str = ""
    expected_output: str
    hop_count: int = 1


class Handoff(BaseModel):
    id: UUID
    sender: Slug = Field(alias="from")
    to: Slug
    intent: str
    note: str
    expected_output: str
    artifact_ids: list[UUID]
    status: str
    created_at: datetime
    approval_id: UUID | None
    parent_run_id: UUID | None
    hop_count: int


class Approval(BaseModel):
    id: UUID
    agent: Slug
    action: str
    title: str
    risk: Literal["low", "medium", "high"]
    preview: dict
    affected: list[str]
    payload_hash: str
    status: str
    expires_at: datetime
    created_at: datetime
    run_id: UUID | None


class Heartbeat(BaseModel):
    alive: bool
    last_heartbeat: datetime | None


class Isolation(BaseModel):
    available: bool
    reason: str | None


class ModelHealth(BaseModel):
    status: Literal["ok", "unconfigured", "unreachable"]
    detail: str


class Health(BaseModel):
    models: ModelHealth
    status: Literal["ok", "degraded"]
    db: bool
    worker: Heartbeat
    sandbox: Isolation
    version: str


class Activity(BaseModel):
    id: UUID
    at: datetime
    actor: str
    action: str
    entity_kind: str
    entity_id: UUID
    summary: str


class UsageDay(Usage):
    date: CalendarDate


class UsageHistory(BaseModel):
    days: list[UsageDay]


class Notification(BaseModel):
    id: UUID
    kind: Literal["approval", "run_failed", "review_due"]
    title: str
    href: str
    at: datetime


class SearchHit(BaseModel):
    kind: str
    id: UUID
    title: str
    snippet: str
    agent: Slug | None
    href: str


class NextAction(BaseModel):
    agent: Slug
    title: str
    detail: str
    href: str


class Home(BaseModel):
    next_actions: list[NextAction]
    approvals_pending: int
    recent_artifacts: list[Artifact]
    recent_runs: list[Run]
    usage_today: Usage
