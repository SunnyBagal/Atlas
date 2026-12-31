"""Pure parser for pasted notes: one proposal per line. The text is only ever data."""

import re
import unicodedata
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, timedelta

MAX_TITLE = 300
DAYS = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
MONTHS = [
    "january",
    "february",
    "march",
    "april",
    "may",
    "june",
    "july",
    "august",
    "september",
    "october",
    "november",
    "december",
]
_DAY = "|".join(f"{d[:3]}(?:{d[3:]})?" for d in DAYS) + "|tues|thur|thurs"
_MONTH = "|".join(f"{m[:3]}(?:{m[3:]})?" if m != "may" else m for m in MONTHS) + "|sept"
_LEAD = r"(?:\b(?:due|by|before|on)\s+(?:on\s+|by\s+)?)?"


def _date(body: str) -> re.Pattern[str]:
    return re.compile(rf"{_LEAD}(?<![\w/.-])(?:{body})(?![\w/-])", re.IGNORECASE)


ISO = _date(r"(?P<y>\d{4})-(?P<m>\d{2})-(?P<d>\d{2})")
# "1.5" is a number, so a dotted date needs its year.
SLASH = _date(
    r"(?P<a>\d{1,2})(?:/(?P<b>\d{1,2})(?:/(?P<y>\d{4}|\d{2}))?|\.(?P<b2>\d{1,2})\.(?P<y2>\d{4}))"
)
DAY_MONTH = _date(
    rf"(?P<d>\d{{1,2}})(?:st|nd|rd|th)?\s+(?P<m>{_MONTH})\.?(?:,?\s+(?P<y>\d{{4}}))?"
)
MONTH_DAY = _date(
    rf"(?P<m>{_MONTH})\.?\s+(?P<d>\d{{1,2}})(?:st|nd|rd|th)?(?:,?\s+(?P<y>\d{{4}}))?"
)
RELATIVE = _date(r"today|tonight|tomorrow|tmrw")
IN_DAYS = _date(r"in\s+(?P<n>\d{1,3})\s+(?P<unit>days?|weeks?)")
VAGUE = _date(
    rf"next\s+(?:{_DAY}|week|month)|this\s+(?:week|month|weekend)|"
    r"(?:the\s+)?end\s+of\s+(?:the\s+)?(?:day|week|month|year)|eow|eom|soon|later|asap"
)
WEEKDAY = re.compile(
    rf"(?:\b(?:due|by|before|on|this)\s+(?:on\s+)?)(?P<w>{_DAY})\b", re.IGNORECASE
)
LAST_WEEKDAY = re.compile(rf"(?<!\w)(?P<w>{_DAY})\s*$", re.IGNORECASE)
ESTIMATE = re.compile(
    r"(?<![\w.])[~(]?\s*(?:(?P<h>\d{1,2}(?:\.\d{1,2})?)\s*(?:h|hrs?|hours?)(?:\s*(?P<hm>\d{1,2})\s*(?:m|mins?|minutes?)?)?"
    r"|(?P<m>\d{1,4})\s*(?:m|mins?|minutes?))\)?(?!\w)",
    re.IGNORECASE,
)
BULLET = re.compile(r"^\s*(?:[-*•+]\s+|\d{1,3}[.)]\s+)?(?:\[[ xX]?\]\s*)?")
PROJECT = re.compile(r"(?<!\S)#([\w-]{1,80})")


@dataclass(frozen=True)
class Known:
    id: str
    title: str


@dataclass(frozen=True)
class Item:
    title: str
    project_id: str | None
    due_on: date | None
    due_ambiguous: bool
    due_text: str | None
    estimate_minutes: int | None
    confidence: str
    duplicate_of: str | None


def normal(title: str) -> str:
    """Comparison key: case, accents, punctuation and spacing do not matter."""
    plain = unicodedata.normalize("NFKD", title.casefold())
    plain = "".join(c for c in plain if not unicodedata.combining(c))
    return " ".join(re.findall(r"\w+", plain))


def clean(text: str) -> str:
    return "".join(
        c if c == "\n" or unicodedata.category(c)[0] != "C" else " " for c in text
    )


def make(y: int, m: int, d: int) -> date | None:
    try:
        return date(y, m, d)
    except ValueError:
        return None


def month(text: str) -> int:
    return [m[:3] for m in MONTHS].index(text.lower()[:3]) + 1


def weekday(text: str, today: date) -> date | None:
    """The next one after today. The same weekday as today is ambiguous."""
    ahead = ([d[:3] for d in DAYS].index(text.lower()[:3]) - today.weekday()) % 7
    return today + timedelta(days=ahead) if ahead else None


def upcoming(y: str | None, m: int, d: int, today: date) -> date | None:
    if y:
        return make(int(y) + (2000 if len(y) == 2 else 0), m, d)
    # 29 February may be up to eight years away.
    for year in range(today.year, today.year + 9):
        found = make(year, m, d)
        if found and found >= today:
            return found
    return None


def due(text: str, today: date) -> tuple[date | None, re.Match[str] | None]:
    """The first date phrase. A match without a date means the owner must confirm it."""
    if m := ISO.search(text):
        return make(int(m["y"]), int(m["m"]), int(m["d"])), m
    if m := SLASH.search(text):
        a, b, year = int(m["a"]), int(m["b"] or m["b2"]), m["y"] or m["y2"]
        # Day first or month first is only certain when one reading is impossible.
        options = {
            x for x in (upcoming(year, b, a, today), upcoming(year, a, b, today)) if x
        }
        return (options.pop() if len(options) == 1 else None), m
    if m := DAY_MONTH.search(text) or MONTH_DAY.search(text):
        return upcoming(m["y"], month(m["m"]), int(m["d"]), today), m
    if m := IN_DAYS.search(text):
        weeks = m["unit"].lower().startswith("week")
        return today + timedelta(days=int(m["n"]) * (7 if weeks else 1)), m
    if m := VAGUE.search(text):
        return None, m
    if m := RELATIVE.search(text):
        ahead = m[0].lower().endswith(("tomorrow", "tmrw"))
        return today + timedelta(days=ahead), m
    if m := WEEKDAY.search(text) or LAST_WEEKDAY.search(text):
        return weekday(m["w"], today), m
    return None, None


def estimate(text: str) -> tuple[int | None, re.Match[str] | None]:
    m = ESTIMATE.search(text)
    if not m:
        return None, None
    total = int(m["m"]) if m["m"] else round(float(m["h"]) * 60) + int(m["hm"] or 0)
    return (total, m) if 1 <= total <= 10080 else (None, None)


def cut(text: str, m: re.Match[str]) -> str:
    return text[: m.start()] + " " + text[m.end() :]


def parse(
    text: str,
    today: date,
    projects: Sequence[Known] = (),
    tasks: Sequence[Known] = (),
) -> list[Item]:
    by_project: dict[str, list[str]] = {}
    for p in projects:
        by_project.setdefault(normal(p.title), []).append(p.id)
    existing: dict[str, str] = {}
    for t in tasks:
        existing.setdefault(normal(t.title), t.id)
    items: list[Item] = []
    seen: set[str] = set()
    for line in clean(text).split("\n"):
        rest = BULLET.sub("", line, count=1).strip()
        if not normal(rest):
            continue
        original = rest
        project, unsure = None, False
        if m := PROJECT.search(rest):
            ids = by_project.get(normal(m[1].replace("-", " ").replace("_", " ")), [])
            if len(ids) == 1:
                project, rest = ids[0], cut(rest, m)
            else:
                unsure = True
        due_on, phrase = due(rest, today)
        if phrase:
            rest = cut(rest, phrase)
        size, found = estimate(rest)
        if found:
            rest = cut(rest, found)
        title = re.sub(r"\s+", " ", rest).strip(" ,;:-–—()") or original
        if normal(title) in seen:
            continue
        seen.add(normal(title))
        ambiguous = bool(phrase) and due_on is None
        past = due_on is not None and due_on < today
        unsure |= ambiguous or past or len(title) > MAX_TITLE
        unsure |= len(normal(title).split()) < 2
        items.append(
            Item(
                title=title[:MAX_TITLE],
                project_id=project,
                due_on=due_on,
                due_ambiguous=ambiguous,
                due_text=phrase[0].strip() if phrase else None,
                estimate_minutes=size,
                confidence="low" if unsure else "high",
                duplicate_of=existing.get(normal(title)),
            )
        )
    return items
