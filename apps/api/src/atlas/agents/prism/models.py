"""PRISM wire types. Writes reject server-computed fields."""

from datetime import date, datetime
from typing import Annotated, Literal, Self
from uuid import UUID, uuid4

from pydantic import AwareDatetime, BaseModel, Field, StringConstraints, model_validator

from atlas.core.models import Input, Run

Title = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)
]
Text = Annotated[str, StringConstraints(max_length=50000)]
Body = Annotated[str, StringConstraints(min_length=1, max_length=50000)]
IDs = Annotated[list[UUID], Field(max_length=500)]
Tags = Annotated[list[Title], Field(max_length=200)]
Count = Annotated[int, Field(strict=True, ge=1, le=2147483647)]
Seed = Annotated[int, Field(strict=True, ge=-2147483648, le=2147483647)]
Amount = Annotated[float, Field(strict=True, allow_inf_nan=False)]
Kind = Literal["preprint", "article", "report", "other"]
Publication = Literal["current", "superseded", "withdrawn", "unknown"]
Read = Literal["unread", "reading", "read"]
Access = Literal["full_text", "abstract_only", "metadata_only"]
Basis = Literal["full_text", "abstract", "metadata"]
ReviewState = Literal["draft", "final"]
Colour = Literal["yellow", "green", "blue", "red"]
Stance = Literal["supported", "contradicted", "unclear"]
ClaimKind = Literal["claim", "result", "limitation", "hypothesis"]
Author = Literal["authors", "owner"]
Outcome = Literal["success", "failure", "inconclusive", "not_run"]


class PrismVersion(Input):
    version: Count


class PrismScore(Input):
    score: int | None = Field(default=None, strict=True, ge=0, le=3)
    reason: Text = ""

    @model_validator(mode="after")
    def justified(self) -> Self:
        if self.score is not None and not self.reason.strip():
            raise ValueError("Explain each score.")
        return self


class PrismRate(Input):
    relevance: PrismScore
    rigor: PrismScore
    novelty: PrismScore
    reproducible: PrismScore
    checked: IDs = Field(default_factory=list)


class PrismTriage(PrismRate):
    based_on: Basis
    total: int | None


class PrismMetadata(Input):
    title: Title
    authors: Tags = Field(default_factory=list)
    year: int | None = Field(None, strict=True, ge=1, le=9999)
    kind: Kind = "other"
    doi: Title | None = None
    arxiv_id: Title | None = None
    url: Text | None = None
    venue: Text | None = None
    abstract: Text | None = None
    published_on: date | None = None
    read: Read = "unread"
    topics: Tags = Field(default_factory=list)
    publication_status: Publication = "unknown"


class PrismCreate(PrismMetadata):
    allow_similar: bool = False


class PrismEdit(PrismVersion):
    title: Title | None = None
    authors: Tags | None = None
    year: int | None = Field(None, strict=True, ge=1, le=9999)
    kind: Kind | None = None
    doi: Title | None = None
    arxiv_id: Title | None = None
    url: Text | None = None
    venue: Text | None = None
    abstract: Text | None = None
    published_on: date | None = None
    read: Read | None = None
    topics: Tags | None = None
    publication_status: Publication | None = None
    allow_similar: bool = False


class PrismExtraction(BaseModel):
    status: Literal["running", "ready", "failed"]
    reason: str | None
    run_id: UUID


class PrismOriginal(BaseModel):
    title: str


class PrismEdition(BaseModel):
    id: UUID
    label: str
    published_on: date | None
    retrieved_at: datetime
    sha256: str | None
    access: Access
    pages: int | None
    empty_pages: list[int]
    file: bool
    extraction: PrismExtraction | None
    merged_from: PrismOriginal | None


class PrismPaper(PrismMetadata, PrismVersion):
    id: UUID
    updated_on: date | None
    retrieved_at: datetime | None
    source: Literal["manual", "pdf", "arxiv", "crossref", "openalex"]
    identifiers: Literal["verified", "unverified"]
    access: Access
    triage: PrismTriage | None
    versions: list[PrismEdition]
    reviews: int
    is_demo: bool


class PrismUpload(BaseModel):
    paper: PrismPaper
    run: Run


class PrismMerge(Input):
    other_id: UUID


class PrismEditionId(Input):
    version_id: UUID


class PrismNewReview(Input):
    version_id: UUID | None = None


class PrismTopics(PrismVersion):
    watch: Tags = Field(default_factory=list)
    exclude: Tags = Field(default_factory=list)


class PrismGroup(Input):
    name: Title


class PrismGroupEdit(PrismVersion, PrismGroup):
    pass


class PrismCollection(BaseModel):
    id: UUID
    version: int
    name: str
    paper_ids: list[UUID]


class PrismMembers(Input):
    paper_ids: IDs


class PrismNoteInput(Input):
    title: Title
    text: Text = ""
    paper_ids: IDs = Field(default_factory=list)


class PrismNoteEdit(PrismVersion):
    title: Title | None = None
    text: Text | None = None
    paper_ids: IDs | None = None


class PrismNote(BaseModel):
    id: UUID
    version: int
    title: str
    text: str
    paper_ids: list[UUID]
    updated_at: datetime


class PrismToggle(Input):
    enabled: bool = Field(strict=True)


class PrismSource(BaseModel):
    id: str
    name: str
    enabled: bool
    last_success_at: datetime | None
    last_error: str | None
    sends: str


class PrismQuery(Input):
    source: Literal["arxiv"]
    query: Title
    max: int = Field(default=10, strict=True, ge=1, le=25)


class PrismCandidate(BaseModel):
    id: UUID
    title: str
    authors: list[str]
    year: int | None
    arxiv_id: str | None
    doi: str | None
    abstract: str | None
    published_on: date | None
    updated_on: date | None
    publication_status: Publication
    watch: list[str]
    excluded_by: list[str]
    paper_id: UUID | None


class PrismSearch(BaseModel):
    id: UUID
    source: str
    query: str
    status: Literal["running", "ready", "failed"]
    reason: str | None
    searched_at: datetime | None
    total: int | None
    candidates: list[PrismCandidate]


class PrismSearching(BaseModel):
    search: PrismSearch
    run: Run


class PrismSelection(Input):
    search_id: UUID
    candidate_ids: list[UUID] = Field(min_length=1, max_length=25)


class PrismSkipped(BaseModel):
    candidate_id: UUID
    paper_id: UUID


class PrismImported(BaseModel):
    added: list[PrismPaper]
    skipped: list[PrismSkipped]


class PrismPaste(Input):
    text: Body
    page: Count | None = None
    section: Text | None = None


class PrismPassage(BaseModel):
    id: UUID
    version_id: UUID
    page: int | None
    section: str | None
    position: int
    text: str
    sha256: str


class PrismSpan(Input):
    passage_id: UUID
    start: int = Field(strict=True, ge=0)
    end: Count


class PrismHighlight(PrismSpan):
    note: Text = ""
    colour: Colour = "yellow"


class PrismMarkEdit(PrismVersion):
    note: Text | None = None
    colour: Colour | None = None


class PrismQuote(BaseModel):
    passage_id: UUID
    start: int
    end: int
    paper_id: UUID
    paper_title: str
    version_id: UUID
    page: int | None
    quote: str


class PrismAnnotation(PrismQuote):
    id: UUID
    version: int
    note: str
    colour: Colour
    created_at: datetime


class PrismLink(PrismSpan):
    relation: Literal["supports", "contradicts"]


class PrismEvidence(PrismQuote):
    relation: Literal["supports", "contradicts"]
    section: str | None


class PrismClaimData(Input):
    text: Body
    by: Author = "authors"
    kind: ClaimKind = "claim"
    stance: Stance = "unclear"
    evidence: list[PrismLink] = Field(default_factory=list, max_length=100)


class PrismClaimCreate(PrismClaimData, PrismVersion):
    review_id: UUID


class PrismClaimEdit(PrismVersion):
    text: Body | None = None
    by: Author | None = None
    kind: ClaimKind | None = None
    stance: Stance | None = None
    evidence: list[PrismLink] | None = Field(None, max_length=100)


class PrismClaim(BaseModel):
    id: UUID
    review_id: UUID
    text: str
    by: Author
    kind: ClaimKind
    stance: Stance
    evidence: list[PrismEvidence]
    missing_numbers: list[str]


class PrismMetric(Input):
    value: Amount | None = None
    unit: Title | None = None
    dataset: Title | None = None
    split: Title | None = None
    n: Count | None = None


class PrismMeasurement(PrismMetric):
    id: UUID = Field(default_factory=uuid4)
    metric: Title
    baseline: Text | None = None


class PrismResultInput(PrismMeasurement):
    evidence: PrismLink | None = None


class PrismResult(PrismMeasurement):
    evidence: PrismEvidence | None


class PrismReviewEdit(PrismVersion):
    question: Text = ""
    background: Text = ""
    method: Text = ""
    data: Text = ""
    baselines: Text = ""
    metrics: Text = ""
    assumptions: Text = ""
    limitations: Text = ""
    critique: Text = ""
    replication: Text = ""
    results: list[PrismResultInput] = Field(default_factory=list, max_length=200)


class PrismReview(BaseModel):
    id: UUID
    version: int
    paper_id: UUID
    version_id: UUID
    status: ReviewState
    basis: Basis
    question: str
    background: str
    method: str
    data: str
    baselines: str
    metrics: str
    assumptions: str
    limitations: str
    critique: str
    replication: str
    claims: list[PrismClaim]
    results: list[PrismResult]
    blockers: list[str]
    updated_at: datetime


class PrismRef(BaseModel):
    id: UUID
    title: str
    year: int | None


class PrismColumn(BaseModel):
    review_id: UUID
    paper: PrismRef
    basis: Basis
    status: ReviewState


class PrismRow(BaseModel):
    field: str
    cells: list[str | None]


class PrismComparisonMetric(BaseModel):
    metric: str
    cells: list[PrismMetric | None]
    comparable: bool
    why_not: list[str]


class PrismComparison(BaseModel):
    columns: list[PrismColumn]
    rows: list[PrismRow]
    metrics: list[PrismComparisonMetric]


class PrismSuggest(Input):
    part: Literal["review", "claims"]
    review_id: UUID


class PrismDecision(Input):
    decision: Literal["accept", "reject"]


class PrismItem(BaseModel):
    id: UUID
    after: dict
    reason: str
    decision: Literal["accept", "reject"] | None


class PrismSuggestion(BaseModel):
    id: UUID
    paper_id: UUID
    review_id: UUID
    part: Literal["review", "claims"]
    status: Literal["generating", "ready", "failed"]
    provider: str | None
    model: str | None
    is_mock: bool
    created_at: datetime
    items: list[PrismItem]
    dropped: int
    reason: str | None


class PrismProposing(BaseModel):
    suggestion: PrismSuggestion
    run: Run


class PrismPlan(Input):
    title: Title
    hypothesis: Text = ""
    falsified_by: Text = ""
    baselines: Text = ""
    controls: Text = ""
    seeds: list[Seed] = Field(default_factory=list, max_length=500)
    data_source: Text = ""
    metric: Text = ""
    analysis_plan: Text = ""
    success_rule: Text = ""
    failure_rule: Text = ""
    estimate_minutes: int | None = Field(None, strict=True, ge=0, le=2147483647)
    paper_ids: IDs = Field(default_factory=list)


class PrismPlanEdit(PrismVersion):
    title: Title | None = None
    hypothesis: Text = ""
    falsified_by: Text = ""
    baselines: Text = ""
    controls: Text = ""
    seeds: list[Seed] = Field(default_factory=list)
    data_source: Text = ""
    metric: Text = ""
    analysis_plan: Text = ""
    success_rule: Text = ""
    failure_rule: Text = ""
    estimate_minutes: int | None = Field(None, strict=True, ge=0)
    paper_ids: IDs = Field(default_factory=list)


class PrismDeviation(BaseModel):
    at: datetime
    text: str


class PrismDeviate(PrismVersion):
    text: Title


class PrismAbandon(PrismVersion):
    reason: Title


class PrismFinish(PrismVersion):
    finding: Body


class PrismObservation(Input):
    name: Title
    value: Amount | None
    unit: Title | None


class PrismRecorded(Input):
    environment: Text = ""
    seed: Seed | None = None
    observations: list[PrismObservation] = Field(default_factory=list, max_length=200)
    outcome: Outcome | None = None
    note: Text = ""
    started_at: AwareDatetime | None = None
    finished_at: AwareDatetime | None = None


class PrismRunEdit(Input):
    outcome: Outcome | None = None
    note: Text = ""


class PrismRun(BaseModel):
    id: UUID
    origin: Literal["recorded", "sandbox"]
    status: Literal[
        "queued", "running", "awaiting_approval", "succeeded", "failed", "cancelled"
    ]
    started_at: datetime | None
    finished_at: datetime | None
    environment: str
    code_sha256: str | None
    code: str | None
    stdout: str | None
    problem: str | None
    seed: int | None
    observations: list[PrismObservation]
    artifact_ids: list[UUID]
    outcome: Outcome | None
    note: str


class PrismExperiment(PrismPlan):
    id: UUID
    version: int
    status: Literal["design", "locked", "finished", "abandoned"]
    plan_sha256: str | None
    deviations: list[PrismDeviation]
    runs: list[PrismRun]
    finding: str | None
    blockers: list[str]


class PrismSandbox(Input):
    code: Body
    seed: Seed | None = None
    approved_sha256: str


class PrismRunning(BaseModel):
    experiment_run: PrismRun
    run: Run


class PrismShare(Input):
    to: Literal["forge", "lens", "signal", "radar"]
    note: Text = ""


class PrismExport(PrismMembers):
    format: Literal["bibtex", "csv", "md"]
