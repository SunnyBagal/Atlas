"""Request and response bodies of /content. They follow API_CONTRACTS.md v3.1."""

from datetime import date, datetime
from typing import Annotated, Any, Literal, Self
from uuid import UUID

from pydantic import (
    AfterValidator,
    BaseModel,
    Field,
    StringConstraints,
    ValidationInfo,
    field_validator,
    model_validator,
)

from atlas.core.models import Artifact, Input, ListPage, Run, Slug

from .links import Platform
from .writing import MOST_BLOCKS, Action, Format, HookKind


def _readable(text: str) -> str:
    if "\x00" in text:
        raise ValueError("The text contains a character that cannot be saved")
    return text


Readable = AfterValidator(_readable)
Day = Annotated[date, Field(ge=date(2000, 1, 1), le=date(2100, 12, 31))]
Title = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=300),
    Readable,
]
Text = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=4000),
    Readable,
]
Long = Annotated[str, StringConstraints(max_length=20000), Readable]
Short = Annotated[
    str, StringConstraints(strip_whitespace=True, max_length=300), Readable
]
Url = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, max_length=2000, pattern=r"^[Hh][Tt][Tt][Pp][Ss]?://\S+$"
    ),
    Readable,
]
Words = list[Title]
Privacy = Literal["private", "ok_to_publish", "unsure"]
IdeaStatus = Literal["inbox", "drafting", "used", "dropped"]
DraftStatus = Literal["generating", "editing", "ready", "published", "failed"]
ClaimKind = Literal["measured", "experience", "opinion", "hypothesis", "unsorted"]


def merge(model: type[Input], old: dict[str, Any], patch: Input) -> dict[str, Any]:
    """The full record after a patch, checked by the same rules as a new one."""
    kept = {k: old[k] for k in model.model_fields if k in old}
    sent = patch.model_dump(exclude_unset=True, exclude={"version"})
    return model.model_validate(kept | sent).model_dump()


class VoiceInput(Input):
    version: int = 0
    audience: Long = ""
    topics: Words = Field([], max_length=100)
    tone: Words = Field([], max_length=100)
    avoid: Words = Field([], max_length=100)
    prefer_words: Words = Field([], max_length=100)
    never_words: Words = Field([], max_length=100)
    claim_boundaries: Words = Field([], max_length=100)
    posts_per_week: Annotated[int, Field(ge=0, le=100)] | None = None
    x_limit: Annotated[int, Field(ge=1, le=25000)] = 280


class Completeness(BaseModel):
    missing: list[str]


class VoiceProfile(VoiceInput):
    completeness: Completeness


class SampleInput(Input):
    title: Title
    text: Annotated[str, StringConstraints(min_length=1, max_length=20000), Readable]
    approved: bool = False

    @field_validator("text")
    @classmethod
    def has_text(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("The sample is empty")
        return value


class SamplePatch(Input):
    approved: bool


class StyleSample(BaseModel):
    id: UUID
    title: str
    text: str
    approved: bool
    created_at: datetime
    is_demo: bool


class SampleConflict(BaseModel):
    setting: str
    text: str
    sample_ids: list[UUID]


class SamplePage(ListPage[StyleSample]):
    conflicts: list[SampleConflict]


class IdeaSourceInput(Input):
    id: UUID | None = None
    kind: Literal["note", "artifact", "link"]
    title: Title
    artifact_id: UUID | None = None
    url: Url | None = None
    private: bool | None = None

    @model_validator(mode="after")
    def complete(self) -> Self:
        if (self.kind == "artifact") != (self.artifact_id is not None):
            raise ValueError("An artifact source needs artifact_id, and only that one")
        if (self.kind == "link") != (self.url is not None):
            raise ValueError("A link source needs url, and only that one")
        return self


class IdeaSource(BaseModel):
    id: UUID
    kind: Literal["note", "artifact", "link"]
    title: str
    artifact_id: UUID | None
    url: str | None
    from_agent: Slug | None
    private: bool


Sources = Annotated[list[IdeaSourceInput], Field(max_length=20)]


class IdeaFields(Input):
    title: Title
    note: Long = ""
    audience: Short | None = None
    angle: Short | None = None
    topic: Short | None = None
    privacy: Privacy = "unsure"
    status: IdeaStatus = "inbox"


class IdeaInput(Input):
    """A new idea is always unsure: whether it may be published is a decision."""

    title: Title
    note: Long = ""
    audience: Short | None = None
    angle: Short | None = None
    topic: Short | None = None
    sources: Sources = Field([], max_length=20)
    allow_similar: bool = False


class IdeaPatch(Input):
    version: int
    title: Title | None = None
    note: Long | None = None
    audience: Short | None = None
    angle: Short | None = None
    topic: Short | None = None
    privacy: Privacy | None = None
    status: IdeaStatus | None = None
    sources: Sources | None = None


class ContentIdea(BaseModel):
    id: UUID
    version: int
    title: str
    note: str
    audience: str | None
    angle: str | None
    topic: str | None
    privacy: Privacy
    status: IdeaStatus
    sources: list[IdeaSource]
    duplicate_of: UUID | None
    created_at: datetime
    is_demo: bool


class ContentInboxItem(BaseModel):
    handoff_id: UUID
    sender: Slug = Field(alias="from")
    note: str
    artifacts: list[Artifact]


class BlockInput(Input):
    id: UUID | None = None
    text: Annotated[str, StringConstraints(max_length=25000), Readable]
    alt_text: Annotated[str, StringConstraints(max_length=1000), Readable] | None = None


Blocks = Annotated[list[BlockInput], Field(max_length=MOST_BLOCKS)]


def _fits(format: str, blocks: list[BlockInput]) -> None:
    if format == "post" and len(blocks) > 1:
        raise ValueError("A post has one block. Use a thread for more")
    if sum(len(b.text) for b in blocks) > 100_000:
        raise ValueError("The draft is too long")


class WriteRequest(Input):
    format: Format
    instructions: Annotated[str, StringConstraints(max_length=2000), Readable] = ""


class ContentDraftInput(Input):
    format: Format
    idea_id: UUID | None = None
    blocks: Blocks = Field([], max_length=MOST_BLOCKS)

    @field_validator("blocks")
    @classmethod
    def fits(cls, value: list[BlockInput], info: ValidationInfo) -> list[BlockInput]:
        if any(b.id for b in value):
            raise ValueError("A new draft has no block ids yet")
        _fits(info.data.get("format", "thread"), value)
        return value


class BlocksInput(Input):
    version: int
    blocks: Blocks

    @field_validator("blocks")
    @classmethod
    def unique(cls, value: list[BlockInput]) -> list[BlockInput]:
        ids = [b.id for b in value if b.id]
        if len(ids) != len(set(ids)):
            raise ValueError("A block id is sent twice")
        _fits("thread", value)
        return value


class ContentDraftPatch(Input):
    version: int
    chosen_hook_id: UUID | None = None
    privacy: Privacy | None = None


class RestoreInput(Input):
    version: int
    number: int


class ReadyInput(Input):
    version: int


class CharacterCount(BaseModel):
    used: int
    limit: int | None
    over: bool
    certain: bool


class ContentBlock(BaseModel):
    id: UUID
    text: str
    alt_text: str | None
    count: CharacterCount


class ContentHook(BaseModel):
    id: UUID
    text: str
    kind: HookKind


class ClaimSource(Input):
    artifact_id: UUID | None = None
    url: Url | None = None
    note: Short | None = None


class ContentClaim(BaseModel):
    id: UUID
    block_id: UUID
    text: str
    kind: ClaimKind
    status: Literal["open", "confirmed", "reworded", "stale"]
    source: ClaimSource | None
    mismatch: list[str]


class ContentClaimPatch(Input):
    kind: ClaimKind | None = None
    status: Literal["open", "confirmed", "reworded", "stale"] | None = None
    source: ClaimSource | None = None
    confirm_mismatch: bool = False
    # Optional: the sentence the owner saw. Another text now gives 409.
    text: Annotated[str, StringConstraints(max_length=25000)] | None = None


class ContentFlag(BaseModel):
    id: UUID
    kind: Literal[
        "secret",
        "contact",
        "private_path",
        "private_source",
        "never_word",
        "hype",
        "over_limit",
        "missing_alt",
    ]
    block_id: UUID | None
    start: int | None
    end: int | None
    label: str
    blocking: bool
    resolved: bool


class ClaimInput(Input):
    block_id: UUID
    start: int = Field(ge=0)
    end: int = Field(ge=1)


class UnlistedSentence(BaseModel):
    block_id: UUID
    start: int
    end: int


class FlagPatch(Input):
    resolved: bool


class Blocker(BaseModel):
    kind: Literal["claim", "flag", "privacy", "empty"]
    text: str
    id: UUID | None


class DraftVersion(BaseModel):
    number: int
    created_at: datetime
    reason: str
    sha256: str


class VersionBlock(BaseModel):
    text: str
    alt_text: str | None


class VersionText(BaseModel):
    number: int
    blocks: list[VersionBlock]


class ContentDraft(BaseModel):
    id: UUID
    version: int
    idea_id: UUID | None
    title: str
    format: Format
    status: DraftStatus
    privacy: Privacy
    hooks: list[ContentHook]
    chosen_hook_id: UUID | None
    blocks: list[ContentBlock]
    claims: list[ContentClaim]
    unlisted: list[UnlistedSentence]
    flags: list[ContentFlag]
    blockers: list[Blocker]
    content_sha256: str
    ready_sha256: str | None
    versions: list[DraftVersion]
    provider: str | None
    model: str | None
    is_mock: bool
    run_id: UUID | None
    created_at: datetime
    updated_at: datetime
    is_demo: bool


class ContentDraftSummary(BaseModel):
    id: UUID
    version: int
    title: str
    idea_id: UUID | None
    format: Format
    status: DraftStatus
    ready_sha256: str | None
    blocks: int
    open_claims: int
    blocking_flags: int
    is_mock: bool
    updated_at: datetime
    is_demo: bool


class ContentDraftRun(BaseModel):
    draft: ContentDraft
    run: Run


class EditInput(Input):
    block_id: UUID
    start: int = Field(ge=0)
    end: int = Field(ge=1)
    action: Action

    @model_validator(mode="after")
    def ordered(self) -> Self:
        if self.end <= self.start:
            raise ValueError("Select some text first")
        return self


class EditProposal(BaseModel):
    id: UUID
    draft_id: UUID
    block_id: UUID
    action: Action
    start: int
    end: int
    before: str
    after: str
    new_claims: list[str]
    status: Literal["generating", "open", "accepted", "rejected", "failed", "stale"]
    provider: str | None
    model: str | None
    is_mock: bool


class EditRun(BaseModel):
    proposal: EditProposal
    run: Run


class ProposalDecision(Input):
    decision: Literal["accept", "reject"]


class PublicationInput(Input):
    draft_id: UUID | None = None
    platform: Platform
    url: Url
    published_on: Day
    text_changed: bool


class Publication(BaseModel):
    id: UUID
    draft_id: UUID | None
    title: str
    platform: Platform
    post_id: str | None
    url: str
    published_on: date
    text_changed: bool
    approved_sha256: str | None
    format: Format | None
    topic: str | None
    created_at: datetime
    is_demo: bool


class SlotFields(Input):
    date: Day
    draft_id: UUID | None = None
    idea_id: UUID | None = None
    note: Long = ""

    @model_validator(mode="after")
    def single(self) -> Self:
        if self.draft_id and self.idea_id:
            raise ValueError("Plan a draft or an idea, not both")
        return self


class SlotPatch(Input):
    version: int
    date: Day | None = None
    draft_id: UUID | None = None
    idea_id: UUID | None = None
    note: Long | None = None


class EditorialSlot(BaseModel):
    id: UUID
    version: int
    date: date
    draft_id: UUID | None
    idea_id: UUID | None
    title: str | None
    state: Literal["note", "idea", "editing", "ready", "published"]
    note: str


class WeekWarning(BaseModel):
    week_of: date
    text: str


class EditorialCalendar(BaseModel):
    slots: list[EditorialSlot]
    publications: list[Publication]
    warnings: list[WeekWarning]
    posts_per_week: int | None
    note: str


Amount = Annotated[int, Field(ge=0, lt=10**15)]


class MetricSnapshot(Input):
    publication_id: UUID
    measured_on: Day
    impressions: Amount | None = None
    likes: Amount | None = None
    replies: Amount | None = None
    reposts: Amount | None = None
    clicks: Amount | None = None
    source: Literal["csv", "manual"] = "manual"

    @model_validator(mode="after")
    def has_number(self) -> Self:
        values = (self.impressions, self.likes, self.replies, self.reposts, self.clicks)
        if all(v is None for v in values):
            raise ValueError("A snapshot needs at least one number")
        return self


class SavedSnapshot(MetricSnapshot):
    id: UUID


class MetricRows(Input):
    rows: list[MetricSnapshot] = Field(min_length=1, max_length=5000)


class MetricFile(Input):
    csv: str = Field(max_length=2_000_000)


class UnmatchedRow(BaseModel):
    line: int
    text: str
    reason: str


class ParsedMetrics(BaseModel):
    rows: list[MetricSnapshot]
    unmatched: list[UnmatchedRow]
    warnings: list[str]


class SavedMetrics(BaseModel):
    items: list[SavedSnapshot]


class EngagementRate(BaseModel):
    value: float | None
    numerator: int | None
    denominator: int | None


class PostResult(BaseModel):
    publication: Publication
    latest: SavedSnapshot | None
    engagement: EngagementRate


class ResultGroup(BaseModel):
    by: Literal["format", "topic"]
    name: str
    n: int
    median: float | None


class ResultComparison(BaseModel):
    allowed: bool
    reason: str


class ContentAnalytics(BaseModel):
    posts: list[PostResult]
    groups: list[ResultGroup]
    comparison: ResultComparison
    notes: list[str]


class ExperimentInput(Input):
    hypothesis: Text
    one_change: Text
    measure: Text
    needed_posts: Annotated[int, Field(ge=1, le=1000)]
    status: Literal["planned", "running", "done", "dropped"] = "planned"
    result_note: Long = ""


class ExperimentPatch(Input):
    version: int
    hypothesis: Text | None = None
    one_change: Text | None = None
    measure: Text | None = None
    needed_posts: Annotated[int, Field(ge=1, le=1000)] | None = None
    status: Literal["planned", "running", "done", "dropped"] | None = None
    result_note: Long | None = None


class ContentExperiment(BaseModel):
    id: UUID
    version: int
    hypothesis: str
    one_change: str
    measure: str
    needed_posts: int
    status: Literal["planned", "running", "done", "dropped"]
    result_note: str
    created_at: datetime
    is_demo: bool
