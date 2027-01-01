"""What a trace says about time. Pure functions.

Parallel spans are never added up: each moment belongs to one kind, so the kinds
and the unknown time together are exactly the wall time.
"""

from collections import Counter
from collections.abc import Collection
from itertools import pairwise

from .models import ArchitectRepeated, ArchitectSpan, ArchitectWhatIf

# When two things happen at once, the moment counts for the first of these.
KINDS = ("model", "tool", "local", "queue")
LITTLE = 5.0


def closed(spans: Collection[ArchitectSpan]) -> list[ArchitectSpan]:
    return [
        s
        for s in spans
        if s.end_ms is not None and s.end_ms > s.start_ms and s.kind != "unknown"
    ]


def moments(
    spans: Collection[ArchitectSpan], wall: int
) -> list[tuple[int, int, list[ArchitectSpan]]]:
    """The time from 0 to `wall`, cut at every border, with the innermost spans
    of each piece. A parent counts only where none of its children runs."""
    known = closed(spans)
    cuts = {0, wall}
    for s in known:
        assert s.end_ms is not None
        cuts |= {min(max(x, 0), wall) for x in (s.start_ms, s.end_ms)}
    result = []
    for a, b in pairwise(sorted(cuts)):
        running = [s for s in known if s.start_ms <= a and (s.end_ms or 0) >= b]
        parents = {s.parent for s in running}
        result.append((a, b, [s for s in running if s.id not in parents]))
    return result


def by_kind(
    spans: Collection[ArchitectSpan], wall: int | None
) -> dict[str, int | None]:
    if wall is None:
        return dict.fromkeys((*KINDS, "unknown"))
    total: dict[str, int | None] = dict.fromkeys((*KINDS, "unknown"), 0)
    for a, b, running in moments(spans, wall):
        kinds = {s.kind for s in running}
        kind = next((k for k in KINDS if k in kinds), "unknown")
        total[kind] = (total[kind] or 0) + b - a
    return total


def with_gaps(spans: list[ArchitectSpan], wall: int | None) -> list[ArchitectSpan]:
    """Adds the time that nothing measured, so that it cannot be overlooked."""
    gaps: list[ArchitectSpan] = []
    if wall is not None:
        open_from: int | None = None
        for a, b, running in [*moments(spans, wall), (wall, wall, [None])]:
            if not running and a < b:
                open_from = a if open_from is None else open_from
            elif open_from is not None:
                gaps.append(
                    ArchitectSpan(
                        id=f"gap-{len(gaps) + 1}",
                        label="Not measured",
                        kind="unknown",
                        start_ms=open_from,
                        end_ms=a,
                        state="unknown",
                    )
                )
                open_from = None
    return sorted([*spans, *gaps], key=lambda s: (s.start_ms, s.end_ms or 0, s.id))


def overlaps(spans: Collection[ArchitectSpan]) -> bool:
    """True when two steps really ran at the same time. A parent does not count."""
    known = closed(spans)
    wall = max((s.end_ms or 0 for s in known), default=0)
    return any(len(running) > 1 for _, _, running in moments(known, wall))


def critical_path(spans: Collection[ArchitectSpan], wall: int | None) -> list[str]:
    """Back from the end: what was running last, and what ran before that."""
    if wall is None:
        return []
    path: list[str] = []
    pieces = moments(spans, wall)
    end = wall
    while end > 0:
        before = [(a, r) for a, b, r in pieces if b <= end and r]
        if not before:
            break
        _, running = before[-1]
        # The longest one decides, because shortening another one changes nothing.
        last = min(running, key=lambda s: (s.start_ms, s.id))
        if last.id not in path:
            path.append(last.id)
        end = min(last.start_ms, before[-1][0])
    return path[::-1]


def repeated(spans: Collection[ArchitectSpan]) -> list[ArchitectRepeated]:
    counts = Counter(s.label for s in spans if s.kind in ("model", "tool"))
    return [
        ArchitectRepeated(label=k, count=n) for k, n in sorted(counts.items()) if n > 1
    ]


def seconds(ms: int) -> str:
    return f"{ms / 1000:.1f} s" if ms >= 100 else f"{ms} ms"


def what_if(
    spans: Collection[ArchitectSpan], wall: int, remove: Collection[str]
) -> ArchitectWhatIf:
    """An upper bound: only the time in which nothing else was running is saved."""
    gone = set(remove)
    while more := {s.id for s in spans if s.parent in gone} - gone:
        gone |= more
    saved = sum(
        b - a
        for a, b, running in moments(spans, wall)
        if running and all(s.id in gone for s in running)
    )
    percent = round(100 * saved / wall, 1) if wall else 0.0
    if not saved:
        text = "This saves no time, because something else runs at the same time."
    else:
        text = f"Without this, the run takes at most {seconds(saved)} less of {seconds(wall)}, which is {percent:g}%."
        if percent <= LITTLE:
            text += " This alone does not justify a rewrite."
    return ArchitectWhatIf(
        wall_ms=wall - saved, saved_ms=saved, saved_percent=percent, text=text
    )
