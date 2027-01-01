"""Request and response bodies of /intel. They follow API_CONTRACTS.md v4 and v4.1."""

from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Any, Literal, Self
from uuid import UUID

from pydantic import (
    AfterValidator,
    BaseModel,
    BeforeValidator,
    Field,
    StringConstraints,
    model_validator,
)

from atlas.core.models import Artifact, Input, ListPage, Run, Slug


def _readable(text: str) -> str:
    if "\x00" in text:
        raise ValueError("The text contains a character that cannot be saved")
    return text


def _blank(value: Any) -> Any:
    return None if isinstance(value, str) and not value.strip() else value


Readable = AfterValidator(_readable)
Day = Annotated[date, Field(ge=date(1990, 1, 1), le=date(2100, 12, 31))]
Title = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=300),
    Readable,
]
Long = Annotated[
    str, StringConstraints(strip_whitespace=True, max_length=8000), Readable
]
Text = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=8000),
    Readable,
]
Label = Annotated[Title | None, BeforeValidator(_blank)]
Url = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, max_length=2000, pattern=r"^[Hh][Tt][Tt][Pp][Ss]?://\S+$"
    ),
    Readable,
]
Hours = Annotated[float, Field(ge=0, le=100_000)]
Percent = Annotated[int, Field(ge=0, le=100, strict=True)]
Recommendation = Literal["build", "reuse", "investigate", "defer", "stop"]
DecisionStatus = Literal["open", "decided", "reopened"]
AlternativeKind = Literal["direct", "substitute", "built_in", "manual", "nothing"]
FeatureState = Literal[
    "observed", "vendor_claimed", "contradicted", "unavailable", "unknown"
]
EvidenceKind = Literal[
    "release_note",
    "pricing",
    "docs",
    "owner_note",
    "interview",
    "feedback",
    "usage",
    "research",
]
Strength = Literal["observed", "independent", "vendor", "guess"]
Side = Literal["for", "against", "neutral"]
FeedbackKind = Literal["request", "usage", "purchase", "opinion", "complaint"]
TrialStatus = Literal["proposed", "running", "closed", "abandoned"]
TrialOutcome = Literal["success", "stop", "inconclusive"]
Part = Literal["memo", "trial", "clusters"]


class IntelDenominator(BaseModel):
    n: int
    of: int
    group: str


class IntelCounts(BaseModel):
    records: int
    origins: int
    denominator: IntelDenominator | None


# Decisions


class IntelObjective(Input):
    personal: Percent = 100
    learning: Percent = 0
    market: Percent = 0

    @model_validator(mode="after")
    def whole(self) -> Self:
        if self.personal + self.learning + self.market != 100:
            raise ValueError("The three weights must add up to 100")
        return self


class IntelRange(Input):
    low: Hours
    high: Hours

    @model_validator(mode="after")
    def ordered(self) -> Self:
        if self.low > self.high:
            raise ValueError("The low value is above the high value")
        return self


class IntelEstimateInput(Input):
    build_hours: IntelRange
    saved_per_week: IntelRange
    upkeep_per_week: IntelRange


class IntelSpan(BaseModel):
    low: float | None
    high: float | None


class IntelNet(BaseModel):
    low: float
    high: float


class IntelEstimate(IntelEstimateInput):
    net_per_week: IntelNet
    break_even_weeks: IntelSpan
    verdict: Literal["pays_back", "uncertain", "never"]
    within_ceiling: bool | None
    text: str


class IntelDecisionInput(Input):
    question: Title
    user: Long = ""
    situation: Long = ""
    workaround: Long = ""
    friction: Long = ""
    outcome: Long = ""
    objective: IntelObjective = IntelObjective()
    hours_ceiling: Hours | None = None
    distribution: Long = ""
    decide_by: Day | None = None
    hypothesis: Long = ""
    revisit_when: Annotated[Long | None, BeforeValidator(_blank)] = None


class IntelDecisionPatch(Input):
    version: int
    question: Title = ""
    user: Long = ""
    situation: Long = ""
    workaround: Long = ""
    friction: Long = ""
    outcome: Long = ""
    objective: IntelObjective = IntelObjective()
    hours_ceiling: Hours | None = None
    distribution: Long = ""
    decide_by: Day | None = None
    hypothesis: Long = ""
    revisit_when: Annotated[Long | None, BeforeValidator(_blank)] = None


class IntelWarning(BaseModel):
    kind: str
    text: str


class IntelDecision(BaseModel):
    id: UUID
    version: int
    question: str
    user: str
    situation: str
    workaround: str
    friction: str
    outcome: str
    objective: IntelObjective
    hours_ceiling: float | None
    distribution: str
    decide_by: date | None
    hypothesis: str
    hypothesis_locked_at: datetime | None
    status: DecisionStatus
    recommendation: Recommendation | None
    reason: str | None
    wrong_if: str | None
    revisit_when: str | None
    warnings: list[IntelWarning]
    counts: IntelCounts
    evidence: int
    memos: int
    estimate: IntelEstimate | None
    created_at: datetime
    updated_at: datetime
    is_demo: bool


class IntelDecide(Input):
    recommendation: Recommendation
    reason: Text
    wrong_if: Text


class IntelReason(Input):
    reason: Text


class IntelHistoryItem(BaseModel):
    id: UUID
    at: datetime
    kind: Literal[
        "opened",
        "hypothesis_locked",
        "decided",
        "reopened",
        "memo",
        "trial_closed",
        "change_marked",
        "corrected",
    ]
    recommendation: Recommendation | None = None
    reason: str | None = None
    wrong_if: str | None = None
    text: str


class IntelHistory(BaseModel):
    items: list[IntelHistoryItem]


# Alternatives, snapshots, matrix


class IntelAlternativeInput(Input):
    decision_id: UUID
    name: Title
    aliases: list[Title] = Field([], max_length=50)
    kind: AlternativeKind
    url: Url | None = None


class IntelAlternativePatch(Input):
    version: int
    name: Title = ""
    aliases: list[Title] = Field([], max_length=50)
    kind: AlternativeKind = "direct"
    url: Url | None = None


class IntelAlternative(BaseModel):
    id: UUID
    version: int
    decision_id: UUID
    name: str
    aliases: list[str]
    kind: AlternativeKind
    url: str | None


class IntelPrice(Input):
    amount: Annotated[Decimal, Field(ge=0, le=1_000_000_000, decimal_places=4)]
    currency: Annotated[
        str, StringConstraints(strip_whitespace=True, pattern=r"^[A-Z]{3}$")
    ]
    period: Literal["month", "year", "once", "free"]
    per: Literal["user", "team", "device"] | None = None

    @model_validator(mode="after")
    def free_is_zero(self) -> Self:
        if (self.period == "free") != (self.amount == 0):
            raise ValueError('Use the period "free" with the amount 0, and only then')
        return self


class IntelPriceOut(BaseModel):
    amount: float
    currency: str
    period: Literal["month", "year", "once", "free"]
    per: Literal["user", "team", "device"] | None


class IntelSnapshotInput(Input):
    alternative_id: UUID
    plan: Label = None
    region: Label = None
    user_type: Label = None
    observed_on: Day
    page_version: Label = None
    url: Url | None = None
    price: IntelPrice | None = None
    text: Annotated[str, StringConstraints(max_length=100_000), Readable] = ""
    check: Literal["ok", "failed"]
    failure: Label = None

    @model_validator(mode="after")
    def complete(self) -> Self:
        if self.check == "ok" and (not self.text.strip() or self.failure):
            raise ValueError("A good check needs the text of the page and no failure")
        if self.check == "failed" and (self.text or self.price or not self.failure):
            raise ValueError("A failed check needs a reason and holds no text or price")
        return self


class IntelSnapshot(BaseModel):
    id: UUID
    alternative_id: UUID
    plan: str | None
    region: str | None
    user_type: str | None
    observed_on: date
    page_version: str | None
    url: str | None
    price: IntelPriceOut | None
    text: str | None
    check: Literal["ok", "failed"]
    failure: str | None
    sha256: str
    stale: bool
    created_at: datetime
    is_demo: bool


class IntelQuoteInput(Input):
    start: Annotated[int, Field(ge=0)]
    end: Annotated[int, Field(ge=1)]


class IntelQuote(BaseModel):
    start: int
    end: int
    text: str


class IntelFeatureInput(Input):
    snapshot_id: UUID
    task: Title
    state: FeatureState
    text: Annotated[
        str, StringConstraints(strip_whitespace=True, max_length=600), Readable
    ] = ""
    quote: IntelQuoteInput | None = None


class IntelCellSource(BaseModel):
    snapshot_id: UUID
    observed_on: date
    state: FeatureState
    text: str
    quote: IntelQuote | None


class IntelCell(BaseModel):
    state: FeatureState
    text: str
    snapshot_id: UUID | None
    quote: IntelQuote | None
    conflict: bool
    sources: list[IntelCellSource]


class IntelColumnSnapshot(BaseModel):
    id: UUID
    plan: str | None
    region: str | None
    user_type: str | None
    observed_on: date
    stale: bool


class IntelLastCheck(BaseModel):
    observed_on: date
    check: Literal["ok", "failed"]
    failure: str | None


class IntelColumn(BaseModel):
    key: str
    alternative: IntelAlternative
    snapshot: IntelColumnSnapshot | None
    last_check: IntelLastCheck | None


class IntelRow(BaseModel):
    task: str
    cells: list[IntelCell]
    comparable: bool
    why_not: list[str]


class IntelMatrixPrice(BaseModel):
    alternative_id: UUID
    column_key: str
    per_month: float | None
    shown: str
    comparable: bool
    why_not: list[str]


class IntelMatrix(BaseModel):
    columns: list[IntelColumn]
    rows: list[IntelRow]
    hidden: int
    prices: list[IntelMatrixPrice]


class IntelRename(Input):
    old: Title = Field(alias="from")
    new: Title = Field(alias="to")


class IntelNamed(BaseModel):
    id: UUID
    name: str


class IntelScope(BaseModel):
    plan: str | None
    region: str | None
    user_type: str | None


class IntelChangeSide(BaseModel):
    snapshot_id: UUID
    observed_on: date
    text: str


class IntelChange(BaseModel):
    id: UUID
    decision_id: UUID
    alternative: IntelNamed
    scope: IntelScope
    kind: Literal["price", "feature", "text", "cosmetic"]
    task: str | None
    before: IntelChangeSide
    after: IntelChangeSide
    consequential: bool
    changes_decision: bool | None


class IntelChangePatch(Input):
    changes_decision: bool | None


# Evidence and feedback


class IntelEvidenceInput(Input):
    decision_id: UUID
    kind: EvidenceKind
    strength: Strength
    side: Side
    title: Title
    excerpt: Annotated[
        str, StringConstraints(strip_whitespace=True, max_length=600), Readable
    ]
    url: Url | None = None
    observed_on: Day
    private: bool = True
    artifact_id: UUID | None = None
    handoff_id: UUID | None = None

    @model_validator(mode="after")
    def from_artifact(self) -> Self:
        if self.handoff_id and not self.artifact_id:
            raise ValueError("Say which artifact of the handoff this is")
        return self


class IntelEvidence(BaseModel):
    id: UUID
    decision_id: UUID
    kind: EvidenceKind
    strength: Strength
    side: Side
    title: str
    excerpt: str
    url: str | None
    observed_on: date
    private: bool
    artifact_id: UUID | None
    from_agent: Slug | None
    created_at: datetime
    is_demo: bool


class IntelParse(Input):
    decision_id: UUID
    text: Annotated[str, StringConstraints(max_length=1_000_000)] | None = None
    csv: Annotated[str, StringConstraints(max_length=1_000_000)] | None = None

    @model_validator(mode="after")
    def one_of_them(self) -> Self:
        if (self.text is None) == (self.csv is None):
            raise ValueError("Send either text or csv")
        return self


class IntelFeedbackInput(Input):
    text: Annotated[
        str,
        StringConstraints(strip_whitespace=True, min_length=1, max_length=5000),
        Readable,
    ]
    author: Annotated[
        str | None, StringConstraints(max_length=200), BeforeValidator(_blank)
    ] = None
    author_ref: Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{32}$")] | None = (
        None
    )
    source: Title
    url: Url | None = None
    posted_on: Day | None = None
    kind: FeedbackKind
    private: bool = True
    counterexample: bool = False


class IntelParsedItem(BaseModel):
    line: int
    text: str
    author_ref: str | None
    source: str
    url: str | None
    posted_on: date | None
    kind: FeedbackKind
    private: bool
    counterexample: bool
    duplicate_of: str | None
    same_origin_as: str | None


class IntelProblem(BaseModel):
    line: int
    text: str
    reason: str


class IntelParsed(BaseModel):
    import_id: UUID
    items: list[IntelParsedItem]
    problems: list[IntelProblem]
    masked: int
    note: str


class IntelAsked(Input):
    group: Title
    of: Annotated[int, Field(ge=1, le=1_000_000_000)]


class IntelImport(Input):
    import_id: UUID
    decision_id: UUID
    items: list[IntelFeedbackInput] = Field(min_length=1, max_length=2000)
    asked: IntelAsked | None = None


class IntelFeedback(BaseModel):
    id: UUID
    version: int
    text: str
    author_ref: str | None
    source: str
    url: str | None
    posted_on: date | None
    kind: FeedbackKind
    origin_id: UUID
    cluster_id: UUID | None
    private: bool
    counterexample: bool
    stale: bool | None


class IntelImported(BaseModel):
    items: list[IntelFeedback]
    counts: IntelCounts
    added: int
    already: int


class IntelFeedbackPage(ListPage[IntelFeedback]):
    counts: IntelCounts
    notes: list[str]
    can_undo: bool


class IntelFeedbackPatch(Input):
    version: int
    kind: FeedbackKind = "opinion"
    private: bool = True
    counterexample: bool = False


class IntelMerge(Input):
    item_ids: list[UUID] = Field(min_length=2, max_length=2000)
    reason: Title


class IntelSplit(Input):
    item_ids: list[UUID] = Field(min_length=1, max_length=2000)
    reason: Title = "Split by the owner"


class IntelUndo(Input):
    decision_id: UUID


class IntelOrigin(BaseModel):
    id: UUID
    item_ids: list[UUID]
    by: Literal["rule", "owner"]
    reason: str


class IntelOrigins(BaseModel):
    items: list[IntelOrigin]
    undone: str | None = None
    can_undo: bool


class IntelClusterInput(Input):
    decision_id: UUID
    task: Title
    trigger: Long = ""
    friction: Long = ""
    consequence: Long = ""
    item_ids: list[UUID] = Field([], max_length=2000)


class IntelClusterPatch(Input):
    version: int
    task: Title = ""
    trigger: Long = ""
    friction: Long = ""
    consequence: Long = ""
    item_ids: list[UUID] = Field([], max_length=2000)


class IntelClusterMerge(Input):
    other_id: UUID


class IntelClusterSplit(Input):
    item_ids: list[UUID] = Field(min_length=1, max_length=2000)
    task: Title


class IntelCluster(BaseModel):
    id: UUID
    version: int
    decision_id: UUID
    task: str
    trigger: str
    friction: str
    consequence: str
    item_ids: list[UUID]
    counts: IntelCounts
    by_kind: dict[FeedbackKind, int]
    counterexamples: int
    stale: int


class IntelClusters(ListPage[IntelCluster]):
    undone: str | None = None
    can_undo: bool


# Memos and trials


class IntelMemoInput(Input):
    recommendation: Recommendation
    best_for: Text
    best_against: Text
    decisive_reason: Text
    wrong_if: Text
    learning_artifact: Annotated[Long | None, BeforeValidator(_blank)] = None
    demand_behaviour: Annotated[Long | None, BeforeValidator(_blank)] = None
    stop_rule: Annotated[Long | None, BeforeValidator(_blank)] = None
    unresolved: list[Text] = Field([], max_length=50)
    evidence_ids: list[UUID] = Field([], max_length=200)
    confirm_unsupported: bool = False


class IntelUnsupported(BaseModel):
    field: str
    sentence: str


class IntelMemoEvidence(BaseModel):
    id: UUID
    title: str
    strength: Strength
    side: Side
    private: bool


class IntelMemo(BaseModel):
    id: UUID
    decision_id: UUID
    number: int
    created_at: datetime
    sha256: str
    recommendation: Recommendation
    best_for: str
    best_against: str
    decisive_reason: str
    wrong_if: str
    learning_artifact: str | None
    demand_behaviour: str | None
    stop_rule: str | None
    unresolved: list[str]
    unsupported: list[IntelUnsupported]
    evidence: list[IntelMemoEvidence]
    counts: IntelCounts
    matrix_sha256: str
    leads_with: str | None
    stale: bool
    stale_reasons: list[str]


class IntelShare(Input):
    to: Literal["foundry", "helm"]
    note: Long = ""


class IntelTrialInput(Input):
    decision_id: UUID
    claim: Title
    unit: Long = ""
    hours_cap: Annotated[float, Field(gt=0, le=100_000)] | None = None
    success_if: Long = ""
    stop_if: Long = ""
    if_success: Long = ""
    if_failure: Long = ""
    prediction: Long = ""


class IntelTrialPatch(Input):
    version: int
    claim: Title = ""
    unit: Long = ""
    hours_cap: Annotated[float, Field(gt=0, le=100_000)] | None = None
    success_if: Long = ""
    stop_if: Long = ""
    if_success: Long = ""
    if_failure: Long = ""
    prediction: Long = ""
    status: TrialStatus = "proposed"
    result: Annotated[Long | None, BeforeValidator(_blank)] = None
    outcome: TrialOutcome | None = None
    owner_decision: Annotated[Long | None, BeforeValidator(_blank)] = None


class IntelTrial(BaseModel):
    id: UUID
    version: int
    decision_id: UUID
    claim: str
    unit: str
    hours_cap: float | None
    success_if: str
    stop_if: str
    if_success: str
    if_failure: str
    prediction: str
    status: TrialStatus
    started_on: date | None
    closed_on: date | None
    result: str | None
    outcome: TrialOutcome | None
    owner_decision: str | None
    created_at: datetime


# Suggestions and inbox


class IntelSuggest(Input):
    part: Part


class IntelSuggestionItem(BaseModel):
    id: UUID
    after: dict[str, Any]
    reason: str
    decision: Literal["accept", "reject"] | None


class IntelSuggestion(BaseModel):
    id: UUID
    decision_id: UUID
    part: Part
    status: Literal["generating", "ready", "failed"]
    provider: str | None
    model: str | None
    is_mock: bool
    dropped: int
    reason: str | None
    items: list[IntelSuggestionItem]
    created_at: datetime


class IntelGeneration(BaseModel):
    suggestion: IntelSuggestion
    run: Run


class IntelVote(Input):
    decision: Literal["accept", "reject"]


class IntelInboxItem(BaseModel):
    handoff_id: UUID
    sender: Slug = Field(alias="from")
    note: str
    artifacts: list[Artifact]


class IntelInbox(BaseModel):
    items: list[IntelInboxItem]
