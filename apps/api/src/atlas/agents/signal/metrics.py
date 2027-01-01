"""Reads numbers from a file and compares posts. Pure functions, no I/O.

An empty cell is unknown, never 0. No sentence here says why a post did well.
"""

import csv
import io
import re
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from statistics import median

from .links import Post, guess

MEASURES = ("impressions", "likes", "replies", "reposts", "clicks")
ACTIONS = MEASURES[1:]
NEEDED = 5
MOST_ROWS = 5000
HEADERS = {
    name: column
    for column, names in {
        "url": "url|link|post link|post url|permalink|tweet permalink|address",
        "post_id": "post id|tweet id|id",
        "measured_on": "measured on|measured|measured at|as of|snapshot date|export date",
        "date": "date|time|posted on|published on|created at|created date",
        "impressions": "impressions|views|impression count",
        "likes": "likes|reactions|favorites|like count",
        "replies": "replies|comments|reply count",
        "reposts": "reposts|retweets|shares|repost count",
        "clicks": "clicks|url clicks|link clicks|click count",
    }.items()
    for name in names.split("|")
}
DATES = ("%Y-%m-%d", "%d %b %Y", "%b %d %Y", "%d %B %Y", "%B %d %Y", "%a %b %d %Y")


@dataclass(frozen=True)
class Published:
    id: str
    post: Post
    on: date


@dataclass
class Parsed:
    rows: list[dict] = field(default_factory=list)
    unmatched: list[dict] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)


def read_count(text: str) -> tuple[int | None, bool]:
    """(value, clear). An empty cell is a clear unknown."""
    text = text.strip()
    if text.casefold() in ("", "-", "\u2014", "n/a", "na", "null", "none"):
        return None, True
    if re.fullmatch(r"\d{1,15}(?:\.0+)?|\d{1,3}(?:,\d{2,3})*,\d{3}", text):
        value = int(text.split(".")[0].replace(",", ""))
        return (value, True) if value < 10**15 else (None, False)
    return None, False


def read_date(text: str) -> date | None:
    """Only dates that can be read in one way. 03/04/2027 is not one."""
    text = " ".join(text.replace(",", " ").split())
    if m := re.match(r"\d{4}-\d{2}-\d{2}(?=$|[T ])", text):
        text = m[0]
    for shape in DATES:
        try:
            return datetime.strptime(text, shape).date()
        except ValueError:
            continue
    return None


def parse_csv(text: str, posts: list[Published], today: date) -> Parsed:
    """Proposals for snapshots. Raises ValueError with a plain reason."""
    result = Parsed()
    text = text.removeprefix("\ufeff")
    head = next((line for line in text.splitlines() if line.strip()), "")
    if not head:
        raise ValueError("The file is empty")
    mark = max(",;\t", key=head.count)
    reader = csv.reader(io.StringIO(text, newline=""), delimiter=mark)
    columns: dict[str, int] = {}
    known = {p.post.key: p for p in posts}
    seen: dict[tuple[str, date], int] = {}
    notes: dict[str, list[int]] = {}

    def note(message: str, line: int) -> None:
        notes.setdefault(message, []).append(line)

    try:
        for line in reader:
            if not any(c.strip() for c in line):
                continue
            number = reader.line_num
            if not columns:
                for i, name in enumerate(line):
                    clean = re.sub(r"[\s_-]+", " ", name.strip().casefold())
                    column = HEADERS.get(clean)
                    if column and column in columns:
                        raise ValueError(f"Two columns hold {column}. Keep one")
                    if column:
                        columns[column] = i
                if not {"url", "post_id"} & columns.keys():
                    raise ValueError("No column holds the address of the post")
                if not set(MEASURES) & columns.keys():
                    raise ValueError("No column holds impressions, likes or clicks")
                continue
            if number > MOST_ROWS:
                raise ValueError(f"More than {MOST_ROWS} lines. Split the file")
            cells = {
                c: line[i].strip() if i < len(line) else "" for c, i in columns.items()
            }
            shown = (cells.get("url") or cells.get("post_id") or "")[:200]

            def skip(reason: str, number=number, shown=shown) -> None:
                result.unmatched.append(
                    {"line": number, "text": shown, "reason": reason}
                )

            post = guess(cells.get("url", ""))
            key = post.key if post else cells.get("post_id", "")
            found = known.get(key) or known.get(f"activity:{key}")
            if not found:
                skip("No recorded publication has this address")
                continue
            day = today
            if cells.get("measured_on"):
                given = read_date(cells["measured_on"])
                if not given:
                    skip("The measuring date cannot be read. Use YYYY-MM-DD")
                    continue
                day = given
            else:
                given = read_date(cells.get("date", ""))
                # A date well after the post cannot be the day of the post.
                if given and given > found.on + timedelta(days=1):
                    day = given
                else:
                    note(
                        "The file does not say when it was measured, so today is used",
                        number,
                    )
            if not found.on <= day <= today:
                skip("The measuring date is before the post or in the future")
                continue
            values: dict[str, int | None] = {}
            for name in MEASURES:
                values[name], clear = read_count(cells.get(name, ""))
                if not clear:
                    note(f"A value for {name} is not a whole number: unknown", number)
            if all(v is None for v in values.values()):
                skip("This line has no numbers")
                continue
            if (found.id, day) in seen:
                skip(f"Line {seen[found.id, day]} has the same post and date")
                continue
            seen[found.id, day] = number
            result.rows.append(
                {"publication_id": found.id, "measured_on": day, "source": "csv"}
                | values
            )
    except csv.Error:
        raise ValueError("The file is not a readable table") from None
    for name in MEASURES:
        if name not in columns:
            result.warnings.append(f"There is no column for {name}: unknown")
    for message, lines in notes.items():
        where = ", ".join(map(str, lines[:10])) + (" and more" if lines[10:] else "")
        result.warnings.append(f"{message} (line {where})")
    return result


@dataclass(frozen=True)
class Engagement:
    value: float | None
    numerator: int | None
    denominator: int | None


def engagement(snapshot: dict | None) -> Engagement:
    """(likes + replies + reposts + clicks) / impressions. Unknown parts stay unknown."""
    if not snapshot:
        return Engagement(None, None, None)
    parts = [snapshot[n] for n in ACTIONS]
    total = None if None in parts else sum(parts)
    shown = snapshot["impressions"]
    value = total / shown if total is not None and shown else None
    return Engagement(value, total, shown)


@dataclass(frozen=True)
class Measured:
    format: str | None
    topic: str | None
    platform: str
    published_on: date
    measured_on: date | None
    value: float | None


@dataclass(frozen=True)
class Group:
    by: str
    name: str
    n: int
    median: float | None


def groups(posts: list[Measured]) -> list[Group]:
    """`n` counts posts with a known rate, because only those are in the median."""
    result = []
    sides: tuple[tuple[str, Callable[[Measured], str | None]], ...] = (
        ("format", lambda p: p.format),
        ("topic", lambda p: p.topic),
    )
    for by, read in sides:
        for name in sorted({n for p in posts if (n := read(p))}):
            values = [p.value for p in posts if read(p) == name and p.value is not None]
            result.append(
                Group(by, name, len(values), median(values) if values else None)
            )
    return result


def comparison(found: list[Group]) -> tuple[bool, str]:
    for by in ("format", "topic"):
        enough = [g for g in found if g.by == by and g.n >= NEEDED]
        if len(enough) >= 2:
            names = " and ".join(g.name for g in enough)
            return (
                True,
                f"{names} have at least {NEEDED} measured posts each. This shows a difference, not a cause.",
            )
    return (
        False,
        f"A comparison needs {NEEDED} posts with a known rate on each side.",
    )


def many(n: int, one: str, more: str | None = None) -> str:
    """ "1 post", "2 posts"."""
    return f"{n} {one if n == 1 else more or one + 's'}"


def notes(posts: list[Measured]) -> list[str]:
    """The limits of these numbers, named every time they apply."""
    if not posts:
        return ["There are no posts in this period."]
    result = []
    known = [p for p in posts if p.value is not None]
    if len(known) < len(posts):
        result.append(
            f"{len(posts) - len(known)} of {many(len(posts), 'post')} {'has' if len(posts) - len(known) == 1 else 'have'} no known rate and {'is' if len(posts) - len(known) == 1 else 'are'} in no median."
        )
    if len(known) < 2 * NEEDED:
        result.append(f"Small sample: {many(len(known), 'post')} with a known rate.")
    if len({p.published_on for p in known}) > 1:
        result.append("The posts were published on different dates.")
    ages = {(p.measured_on - p.published_on).days for p in known if p.measured_on}
    if len(ages) > 1:
        result.append(
            f"They were measured at different ages, from {min(ages)} to {many(max(ages), 'day')}."
        )
    if len({p.platform for p in known}) > 1:
        result.append("The posts are from platforms that count differently.")
    result.append("These numbers describe what happened. They do not show why.")
    return result
