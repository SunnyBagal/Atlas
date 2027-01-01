"""Pure day planner: no I/O, no clock and no model. The same input gives the same plan.

Order: pinned, impact, urgency, unblocks, smaller effort, id. Commitments take
capacity first, then the buffer. Locked blocks of the accepted plan are kept.
Reasons never name another record, so a public task cannot leak a private title.
"""

from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field, replace
from datetime import UTC, date, datetime, time, timedelta
from typing import Any, Literal
from zoneinfo import ZoneInfo

ASSUMED_MINUTES = 60
STALE_DAYS = 14
MAX_OUTCOMES = 3
MINUTE = timedelta(minutes=1)

Kind = Literal["task", "commitment", "break", "buffer"]


@dataclass(frozen=True)
class Task:
    id: str
    title: str
    finish_condition: str | None = None
    status: str = "open"
    minutes: int | None = None
    impact: int = 1
    due_on: date | None = None
    pinned: bool = False
    private: bool = False
    waiting_on: int = 0
    unblocks: int = 0
    paused: bool = False
    source_agent: str | None = None
    source_on: date | None = None


@dataclass(frozen=True)
class Commitment:
    id: str
    title: str
    start_at: datetime
    end_at: datetime


@dataclass(frozen=True)
class Block:
    kind: Kind
    title: str
    minutes: int
    start_at: datetime | None = None
    task_id: str | None = None
    commitment_id: str | None = None
    locked: bool = False
    id: str | None = None

    @property
    def end_at(self) -> datetime | None:
        return self.start_at and self.start_at + self.minutes * MINUTE


@dataclass(frozen=True)
class Day:
    """What is known about one day. `minutes` None means capacity is unknown.

    The host sets `now` only when it plans the current day. `from_now` means that
    `minutes` is time for work from now on, whatever the day held before.
    """

    date: date
    zone: ZoneInfo
    minutes: int | None
    day_start: time | None
    buffer_percent: int = 15
    spent: int = 0
    now: datetime | None = None
    from_now: bool = False


@dataclass
class Draft:
    capacity_minutes: int | None
    rough: bool
    buffer_minutes: int = 0
    scheduled_minutes: int = 0
    overbooked_minutes: int = 0
    top_outcomes: list[dict[str, Any]] = field(default_factory=list)
    blocks: list[Block] = field(default_factory=list)
    deferred: list[dict[str, str]] = field(default_factory=list)
    conflicts: list[dict[str, Any]] = field(default_factory=list)
    assumptions: list[str] = field(default_factory=list)
    suggested_handoffs: list[dict[str, str]] = field(default_factory=list)


def bounds(day: date, zone: ZoneInfo) -> tuple[datetime, datetime]:
    """UTC start and end of a local day. It lasts 23 or 25 hours when clocks change."""
    start = datetime.combine(day, time(), zone).astimezone(UTC)
    return start, datetime.combine(day + timedelta(days=1), time(), zone).astimezone(
        UTC
    )


def urgency(due: date | None, day: date) -> int:
    if due is None:
        return 0
    left = (due - day).days
    return 3 if left <= 0 else 2 if left <= 2 else 1 if left <= 7 else 0


def rank(task: Task, day: date) -> tuple:
    return (
        not task.pinned,
        -task.impact,
        -urgency(task.due_on, day),
        -task.unblocks,
        task.minutes or ASSUMED_MINUTES,
        task.id,
    )


def withheld(task: Task) -> str | None:
    """Why a task cannot be scheduled at all, or None when it is ready."""
    if task.status == "blocked":
        return "Blocked"
    if task.waiting_on:
        return f"Waiting for {plural(task.waiting_on, 'unfinished task')}"
    if task.paused:
        return "Its project or goal is paused"
    return None


def plural(n: int, noun: str) -> str:
    return f"{n} {noun}" + ("" if n == 1 else "s")


def merged(
    spans: Iterable[tuple[datetime, datetime]],
) -> list[tuple[datetime, datetime]]:
    out: list[tuple[datetime, datetime]] = []
    for start, end in sorted(spans):
        if out and start <= out[-1][1]:
            out[-1] = (out[-1][0], max(end, out[-1][1]))
        else:
            out.append((start, end))
    return out


def minutes(spans: Iterable[tuple[datetime, datetime]]) -> int:
    seconds = sum((end - start).total_seconds() for start, end in spans)
    return int(-(-seconds // 60))


def clip(
    items: Iterable[Commitment], window: tuple[datetime, datetime]
) -> list[tuple[Commitment, datetime, datetime]]:
    found = [(c, max(c.start_at, window[0]), min(c.end_at, window[1])) for c in items]
    return sorted((x for x in found if x[1] < x[2]), key=lambda x: (x[1], x[0].id))


def gap(
    taken: list[tuple[datetime, datetime]], start: datetime, end: datetime, need: int
) -> datetime | None:
    """First start of `need` free minutes. `taken` is merged and sorted."""
    cursor = start
    for a, b in taken:
        if b <= cursor:
            continue
        if a - cursor >= need * MINUTE:
            break
        cursor = max(cursor, b)
    return cursor if cursor + need * MINUTE <= end else None


def remaining(
    day: Day, start: datetime, blocks: Sequence[Block], end: datetime
) -> tuple[datetime, int]:
    """Earliest start and the capacity that still exists when part of today is over.

    The working window is day start plus available time. It runs to midnight when
    fixed time ends later. Time already used before now does not shrink what is left.
    """
    assert day.now is not None and day.minutes is not None
    begin = min(max(start, rounded(day.now)), end)
    stop = min(start + day.minutes * MINUTE, end)
    fixed = [(b.kind, b.start_at, b.end_at) for b in blocks if b.start_at and b.end_at]
    if day.day_start is None or any(b > stop for _, _, b in fixed):
        stop = end
    past = [(k, a, min(b, begin)) for k, a, b in fixed if a < begin]
    used = minutes(merged((a, b) for k, a, b in past if k == "commitment"))
    used += sum(minutes([(a, b)]) for k, a, b in past if k != "commitment")
    left = minutes([(begin, max(begin, stop))])
    return begin, min(day.minutes, day.spent + used + left)


def extra(
    day: Day, blocks: Sequence[Block], end: datetime
) -> tuple[datetime, int, int]:
    """Earliest start, capacity and new minutes when the owner has time from now on.

    Commitments, kept blocks and work already logged do not use up the new minutes.
    """
    assert day.now is not None and day.minutes is not None
    begin = min(rounded(day.now), end)
    fixed = [(b.start_at, b.end_at) for b in blocks if b.start_at and b.end_at]
    ahead = merged((max(a, begin), b) for a, b in fixed if b > begin)
    room = min(day.minutes, minutes([(begin, end)]) - minutes(ahead))
    held = minutes(
        merged(
            (b.start_at, b.end_at)
            for b in blocks
            if b.kind == "commitment" and b.start_at and b.end_at
        )
    ) + sum(b.minutes for b in blocks if b.kind != "commitment")
    return begin, day.spent + held + room, room


def rounded(now: datetime) -> datetime:
    """The next full five minutes."""
    step = 5 * 60
    return datetime.fromtimestamp(-(-now.timestamp() // step) * step, UTC)


def committed_minutes(blocks: Sequence[Block]) -> int:
    """Overlapping commitments count once."""
    return minutes(
        merged(
            (b.start_at, b.end_at)
            for b in blocks
            if b.kind == "commitment" and b.start_at and b.end_at
        )
    )


def totals(
    blocks: Sequence[Block], capacity: int | None, buffer: int
) -> dict[str, int]:
    """Totals shown on a plan."""
    committed = committed_minutes(blocks)
    scheduled = sum(b.minutes for b in blocks if b.kind in ("task", "break"))
    left = 0 if capacity is None else capacity - committed - scheduled
    return {
        "buffer_minutes": max(0, min(buffer, left)),
        "scheduled_minutes": scheduled,
        "overbooked_minutes": max(0, -left),
    }


def overlaps(blocks: Sequence[Block]) -> list[dict[str, Any]]:
    timed = sorted(
        (b for b in blocks if b.start_at and b.kind != "buffer"),
        key=lambda b: (b.start_at, b.commitment_id or b.task_id or ""),
    )
    found = []
    for i, a in enumerate(timed):
        for b in timed[i + 1 :]:
            if b.start_at >= a.end_at:  # type: ignore[operator]
                break
            both = a.kind == b.kind == "commitment"
            found.append(
                conflict(
                    "commitment_overlap" if both else "block_overlap",
                    f'"{a.title}" and "{b.title}" overlap',
                    [a.commitment_id or a.task_id, b.commitment_id or b.task_id],
                )
            )
    return found


def conflict(kind: str, text: str, refs: Iterable[str | None]) -> dict[str, Any]:
    return {"kind": kind, "text": text, "refs": [r for r in refs if r]}


def overbooked(blocks: Sequence[Block], over: int) -> list[dict[str, Any]]:
    if not over:
        return []
    refs = [b.commitment_id or b.task_id for b in blocks if b.locked]
    return [
        conflict("overbooked", f"Fixed and planned time is {over} minutes over", refs)
    ]


def stale(task: Task, day: date) -> bool:
    return bool(task.source_on and (day - task.source_on).days > STALE_DAYS)


def outcome(task: Task, need: int, day: date) -> dict[str, Any]:
    urgent = urgency(task.due_on, day)
    why = ["Pinned by you"] if task.pinned else []
    why.append(f"Impact {task.impact} of 3")
    if task.due_on:
        late = (day - task.due_on).days
        why.append(
            f"{plural(late, 'day')} overdue"
            if late > 0
            else "Due on this day"
            if not late
            else f"Due in {plural(-late, 'day')}"
        )
    if task.unblocks:
        why.append(f"Unblocks {plural(task.unblocks, 'task')}")
    step = f"Spend the first {min(need, 25)} minutes on: {task.finish_condition or task.title}"
    if stale(task, day):
        step = "Check that this handoff is still current before you start"
    return {
        "task_id": task.id,
        "title": task.title,
        "finish_condition": task.finish_condition,
        "minutes": need,
        "why": ". ".join(why) + ".",
        "next_action": step,
        "components": {
            "pinned": task.pinned,
            "impact": task.impact,
            "urgency": urgent,
            "unblocks": task.unblocks,
            "effort": need,
        },
    }


SPECIALISTS = (
    ("forge", ("learn", "practice", "practise", "study", "pytorch")),
    ("vector", ("resume", "cv", "interview", "application")),
    ("lens", ("eval", "evals", "evaluation", "benchmark")),
)


def suggestions(tasks: Iterable[Task]) -> list[dict[str, str]]:
    """At most two, and only for postponed work with a clear deliverable."""
    found: list[dict[str, str]] = []
    for task in tasks:
        words = set(task.title.lower().replace("-", " ").split())
        if task.private or task.source_agent or not task.finish_condition:
            continue
        to = next((s for s, keys in SPECIALISTS if words & set(keys)), None)
        if to and len(found) < 2:
            found.append(
                {
                    "to": to,
                    "intent": f"Prepare: {task.title}",
                    "reason": f"It does not fit this day and has a clear result for {to.upper()}",
                }
            )
    return found


def propose(
    day: Day,
    tasks: Sequence[Task],
    commitments: Sequence[Commitment] = (),
    locked: Sequence[Block] = (),
) -> Draft:
    window = bounds(day.date, day.zone)
    fixed = clip(commitments, window)
    plan = Draft(capacity_minutes=day.minutes, rough=day.minutes is None)
    active = [t for t in tasks if t.status in ("open", "blocked")]
    by_id = {t.id: t for t in active}
    ready = sorted(
        (t for t in active if not withheld(t)), key=lambda t: rank(t, day.date)
    )
    ready_ids = {t.id for t in ready}

    keep: list[Block] = []
    gone: list[Block] = []
    for b in locked:
        ok = b.kind in ("task", "break") and (
            b.kind == "break" or b.task_id in ready_ids
        )
        (keep if ok else gone).append(replace(b, locked=True))
    for b in gone:
        plan.conflicts.append(
            conflict(
                "locked_removed",
                f'"{b.title}" was locked but can no longer be scheduled',
                [b.task_id],
            )
        )
    held = {b.task_id for b in keep if b.task_id}

    blocks = [
        Block(
            "commitment",
            c.title,
            minutes([(a, b)]),
            a,
            commitment_id=c.id,
            locked=True,
        )
        for c, a, b in fixed
    ] + keep
    committed = minutes(merged((a, b) for _, a, b in fixed))
    start = window[0]
    if day.day_start is not None:
        start = datetime.combine(day.date, day.day_start, day.zone).astimezone(UTC)
    fresh = None
    if day.from_now and day.now is not None and day.minutes is not None:
        start, plan.capacity_minutes, fresh = extra(day, blocks, window[1])
        clock = start.astimezone(day.zone).strftime("%H:%M")
        plan.assumptions.append(f"Planned from {clock} with {fresh} minutes for work")
    elif day.now is not None and day.minutes is not None:
        begin, plan.capacity_minutes = remaining(day, start, blocks, window[1])
        if begin > start and plan.capacity_minutes < day.minutes:
            clock = begin.astimezone(day.zone).strftime("%H:%M")
            plan.assumptions.append(
                f"Planned from {clock}: the day has room for {plan.capacity_minutes} of {day.minutes} minutes"
            )
        start = begin
    capacity = plan.capacity_minutes
    free = None if capacity is None else max(0, capacity - committed - day.spent)
    buffer = (
        0
        if free is None
        else (free if fresh is None else fresh) * day.buffer_percent // 100
    )
    left = None if free is None else free - buffer - sum(b.minutes for b in keep)
    timed = free is not None and (day.day_start is not None or fresh is not None)
    taken = merged((b.start_at, b.end_at) for b in blocks if b.start_at and b.end_at)

    chosen: dict[str, int] = {b.task_id: 0 for b in keep if b.task_id}
    for b in keep:
        if b.task_id:
            chosen[b.task_id] += b.minutes
    postponed: list[Task] = []
    for t in ready:
        if t.id in held:
            continue
        need = t.minutes or ASSUMED_MINUTES
        reason, at = None, None
        if left is None:
            if len(chosen) >= MAX_OUTCOMES:
                reason = "Available time is unknown, so only three outcomes are listed"
        elif left <= 0:
            reason = "No time left on this day"
        elif need > left:
            reason = f"Needs {need} minutes, {left} left"
        elif timed:
            at = gap(taken, start, window[1], need)
            if at is None:
                reason = f"No unbroken {need}-minute gap"
        if reason:
            postponed.append(t)
            plan.deferred.append({"task_id": t.id, "title": t.title, "reason": reason})
            continue
        chosen[t.id] = need
        blocks.append(Block("task", t.title, need, at, task_id=t.id))
        if left is not None:
            left -= need
        if at:
            taken = merged([*taken, (at, at + need * MINUTE)])

    sums = totals(
        blocks, None if capacity is None else max(0, capacity - day.spent), buffer
    )
    plan.buffer_minutes = sums["buffer_minutes"]
    plan.scheduled_minutes = sums["scheduled_minutes"]
    plan.overbooked_minutes = sums["overbooked_minutes"]
    if plan.buffer_minutes:
        ends = [b.end_at for b in blocks if b.kind == "task" and b.end_at]
        at = (
            gap(taken, max([start, *ends]), window[1], plan.buffer_minutes)
            if timed
            else None
        )
        blocks.append(Block("buffer", "Buffer", plan.buffer_minutes, at))
    # Stable sort: untimed blocks keep their priority order at the end.
    plan.blocks = sorted(blocks, key=lambda b: b.start_at or window[1])
    plan.top_outcomes = [
        outcome(t, chosen[t.id], day.date) for t in ready if t.id in chosen
    ][:MAX_OUTCOMES]
    for t in sorted(active, key=lambda t: rank(t, day.date)):
        if reason := withheld(t):
            plan.deferred.append({"task_id": t.id, "title": t.title, "reason": reason})

    plan.conflicts += overlaps(plan.blocks) + overbooked(
        plan.blocks, plan.overbooked_minutes
    )
    due = [t for t in ready if t.due_on and t.due_on <= day.date]
    late = [t for t in due if t.id not in chosen]
    if late and len(due) > 1:
        need = sum(t.minutes or ASSUMED_MINUTES for t in due)
        plan.conflicts.append(
            conflict(
                "deadlines",
                f"{len(due)} tasks are due and need {need} minutes. They do not all fit",
                [t.id for t in due],
            )
        )
    for t in late:
        plan.conflicts.append(
            conflict("deadline_at_risk", f'"{t.title}" is due but not planned', [t.id])
        )
    for t in postponed:
        if t.pinned:
            plan.conflicts.append(
                conflict(
                    "pinned_deferred", f'"{t.title}" is pinned but does not fit', [t.id]
                )
            )
    for id in chosen:
        if stale(by_id[id], day.date):
            plan.conflicts.append(
                conflict(
                    "stale_source",
                    f'"{by_id[id].title}" comes from a handoff over {STALE_DAYS} days old',
                    [id],
                )
            )

    if plan.rough:
        plan.assumptions.append(
            "Available time is unknown. This is a rough list, not a schedule"
        )
    elif not timed:
        plan.assumptions.append("No day start is set, so tasks have no start times")
    for id in chosen:
        if by_id[id].minutes is None and id not in held:
            plan.assumptions.append(
                f'"{by_id[id].title}" has no estimate, {ASSUMED_MINUTES} minutes assumed'
            )
    if day.spent:
        plan.assumptions.append(
            f"{plural(day.spent, 'minute')} already logged on this day come out of capacity"
        )
    inbox = sum(t.status == "inbox" for t in tasks)
    if inbox:
        plan.assumptions.append(
            f"{plural(inbox, 'inbox item')} not considered: no finish condition agreed yet"
        )
    plan.suggested_handoffs = suggestions(postponed)
    return plan


def reorder(ids: Sequence[str], wanted: dict[str, int]) -> list[str]:
    """Move ids to their final index; the rest keep their relative order.

    Equal indexes keep the old order, and an index past the end means last.
    """
    moved = sorted((i for i in ids if i in wanted), key=lambda i: wanted[i])
    slots: list[int] = []
    for i in moved:
        slots.append(max(wanted[i], slots[-1] + 1 if slots else 0))
    last = len(ids)
    for n in reversed(range(len(slots))):
        last = slots[n] = min(slots[n], last - 1)
    at = dict(zip(slots, moved, strict=True))
    rest = (i for i in ids if i not in wanted)
    return [at[n] if n in at else next(rest) for n in range(len(ids))]


def compare(base: Sequence[Block], new: Sequence[Block]) -> dict[str, list[dict]]:
    """Changes from the accepted plan. Buffers are derived, so they are left out."""

    def item(b: Block) -> dict[str, Any]:
        return {"block_id": b.id, "task_id": b.task_id, "title": b.title}

    def place(b: Block) -> dict[str, Any]:
        return {"start_at": b.start_at, "minutes": b.minutes}

    def key(b: Block) -> tuple:
        # A rescheduled commitment reads as removed and added.
        return (
            (b.task_id,)
            if b.task_id
            else (b.commitment_id or b.title, b.start_at, b.minutes)
        )

    old = {key(b): b for b in base if b.kind != "buffer"}
    now = {key(b): b for b in new if b.kind != "buffer"}
    same = [(old[k], b) for k, b in now.items() if k in old]
    moved = [
        (a, b) for a, b in same if (a.start_at, a.minutes) != (b.start_at, b.minutes)
    ]
    return {
        "added": [item(b) for k, b in now.items() if k not in old],
        "removed": [item(b) for k, b in old.items() if k not in now],
        "moved": [item(b) | {"from": place(a), "to": place(b)} for a, b in moved],
        "kept_locked": [
            item(b)
            for a, b in same
            if a.locked and b.kind != "commitment" and place(a) == place(b)
        ],
    }
