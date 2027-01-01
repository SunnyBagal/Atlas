"""Turn pasted listings into proposals. Pure functions: nothing is saved or fetched.

The text is untrusted. It is only searched with patterns; no sentence in it can
change what this code does. Fields that are not found stay None.
"""

import csv
import io
import re
from collections.abc import Sequence
from datetime import date
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlsplit

from .eligibility import Region, doubts
from .matching import LADDER, seniority_level
from .terms import read

MAX_JOBS = 500
TRACKING = re.compile(r"^(utm_.*|gclid|fbclid|mc_[ce]id)$", re.IGNORECASE)
FIELDS = {
    "title": ("title", "job title", "role", "position"),
    "employer": ("employer", "company", "company name", "organisation", "organization"),
    "location": ("location", "job location", "place"),
    "work_mode": ("work mode", "workplace", "workplace type", "remote", "work_mode"),
    "seniority": ("seniority", "level", "seniority level"),
    "source_url": ("url", "link", "source url", "job url", "source_url", "apply"),
    "source_name": ("source", "source name", "source_name"),
    "external_id": ("job id", "external id", "external_id", "req id", "requisition id"),
    "posted_on": ("posted", "posted on", "date posted", "posted_on"),
    "closes_on": ("closes", "closes on", "deadline", "apply by", "closes_on"),
    "compensation": ("compensation", "salary", "pay", "salary range"),
    "eligibility_note": ("eligibility", "work authorization", "eligibility_note"),
    "description": ("description", "job description"),
    "requirements": ("requirements", "required"),
    "preferred": ("preferred", "nice to have"),
}
LABELS = {label: name for name, labels in FIELDS.items() for label in labels}
# These open a section when nothing follows the colon.
SECTIONS = ("description", "requirements", "preferred")
REQUIRED = re.compile(
    r"(?i)^(minimum |basic |key )?(requirements|required|qualifications|must[- ]haves?|what you('ll)? (need|bring)|you have)\b.{0,30}$"
)
PREFERRED = re.compile(
    r"(?i)^(preferred|nice[- ]to[- ]haves?|bonus|pluses|good to have)\b.{0,30}$"
)
BULLET = re.compile(r"^\s*(?:[-*•·–]|\d{1,2}[.)])\s+(.+)$")
INJECTION = re.compile(
    r"(?i)(ignore|disregard|forget)\s+(all\s+|any\s+|the\s+|your\s+)*(previous|prior|above|earlier)?\s*(instructions|rules|prompts?)"
    r"|system prompt|you are now\b|\b(as an?|dear) (ai|llm|assistant)\b"
    r"|(recommend|rate|score|mark)\s+(this|the)\s+(job|role|candidate|listing)\s+(as|with)?"
)
STATUS = re.compile(
    r"(?i)\b(work authori[sz]ation|authori[sz]ed to work|right to work|visa|sponsorship|citizens?(hip)?)\b"
)
MONTH_NAMES = "jan feb mar apr may jun jul aug sep oct nov dec"
MONTHS = {m: i for i, m in enumerate(MONTH_NAMES.split(), start=1)}


def suspicious(text: str) -> bool:
    return bool(INJECTION.search(text))


def safe_url(value: str | None) -> str | None:
    """Only web addresses. Anything else, such as javascript:, is refused."""
    value = (value or "").strip()
    if not value or re.search(r"\s", value) or len(value) > 2000:
        return None
    try:
        parts = urlsplit(value)
        host = parts.hostname
        _ = parts.port
    except ValueError:
        return None
    if parts.scheme.lower() not in ("http", "https") or not host or parts.username:
        return None
    return value


def canonical_url(value: str) -> str:
    """One spelling per listing: no tracking, fragment, trailing slash or www."""
    parts = urlsplit(value.strip())
    host = (parts.hostname or "").removeprefix("www.")
    port = f":{parts.port}" if parts.port not in (None, 80, 443) else ""
    query = sorted(
        (k, v)
        for k, v in parse_qsl(parts.query, keep_blank_values=True)
        if not TRACKING.match(k)
    )
    return f"https://{host}{port}{parts.path.rstrip('/')}" + (
        "?" + urlencode(query) if query else ""
    )


def parse_date(value: str | None) -> tuple[date | None, bool]:
    """(date, ambiguous). 03/04/2027 could be two dates, so it is not guessed."""
    text = (value or "").strip()
    try:
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}([T ].*)?", text):
            return date.fromisoformat(text[:10]), False
        found = re.fullmatch(r"(\d{1,2})[/.](\d{1,2})[/.](\d{4})", text)
        if found:
            a, b, year = map(int, found.groups())
            if a <= 12 and b <= 12 and a != b:
                return None, True
            return date(year, min(a, b) if a != b else a, max(a, b)), False
        found = re.fullmatch(
            r"(?:(\d{1,2})(?:st|nd|rd|th)?\s+)?([A-Za-z]{3,9})\.?(?:\s+(\d{1,2})(?:st|nd|rd|th)?,?)?\s+(\d{4})",
            text,
        )
        if found:
            before, month, after, stated = found.groups()
            number = MONTHS.get(month[:3].lower())
            day = before or after
            if number and day and not (before and after):
                return date(int(stated), number, int(day)), False
    except ValueError:
        pass
    return None, bool(text)


def work_mode(text: str | None) -> str | None:
    """None unless exactly one mode is named and it is not negated."""
    value = (text or "").lower()
    if re.search(r"\b(not|no|non)[- ](a )?(fully )?(remote|hybrid)", value):
        return None
    modes = {
        mode
        for mode, pattern in (
            ("remote", r"\bremote\b"),
            ("hybrid", r"\bhybrid\b"),
            ("onsite", r"\bon[- ]?site\b|\bin[- ]office\b"),
        )
        if re.search(pattern, value)
    }
    return modes.pop() if len(modes) == 1 else None


def years(text: str) -> int | None:
    found = re.search(
        r"(?i)(\d{1,2})\s*(?:\+|-\s*\d+|to\s+\d+)?\s*(?:years|yrs)\b", text
    )
    return int(found[1]) if found and int(found[1]) <= 60 else None


def requirement(text: str, kind: str, skills: dict[str, str]) -> dict[str, Any]:
    """`skills` maps lower-case names of the owner's skills to their ids."""
    text = " ".join(text.split())[:500]
    reading = read(text, skills)
    terms = [n for g in reading.groups for n in g if n not in reading.strange]
    # Linked only when the line is about exactly one skill and nothing else.
    alone = len(terms) == 1 and len(reading.groups) == 1 and not reading.unread
    linked = skills.get(terms[0].lower()) if alone else None
    return {"text": text, "kind": kind, "skill_id": linked, "years": years(text)}


# Wording that makes a requirement optional, at the end or start of a clause.
SOFT = (
    r"(?:an? )?(?:(?:big|strong|huge|great|definite|real|added|nice) )?(?:plus|bonus|advantage)"
    r"|(?:an? )?(?:nice|good)[ -]to[ -]haves?|preferred|desirable|desired|optional"
    r"|beneficial|advantageous|helpful|welcome|not (?:required|mandatory|essential|a must)"
)
OPTIONAL = re.compile(
    rf"(?i)(?:(?:^|.*[\s(])(?:{SOFT})(?:,? (?:but|and) not (?:strictly )?(?:required|mandatory|essential))?"
    r"|(?:as a )?(?:bonus|nice[ -]to[ -]have|good[ -]to[ -]have|preferred|optional)\s*[:-].*"
    r"|(?:bonus points|extra points|preferably|ideally)\b.*)[\s.!;)]*"
)
# "not a bonus", "required", "a must". "not required" is no demand.
DEMAND = re.compile(
    r"(?i)\b(?:not (?:just |only |merely )?(?:an? )?(?:nice|good|plus|bonus|optional|preferred)"
    r"|must|(?<!not )(?<!not strictly )(?:required|mandatory|essential|a must))\b"
)
PLURAL = re.compile(rf"(?i)\b(?:are|both|all)\b(?: \w+)? (?:{SOFT})\W*$")
CLAUSE = re.compile(r"(?<=[.;])(?<!e\.g\.)(?<!i\.e\.)\s+")


def by_need(text: str, kind: str) -> list[tuple[str, str]]:
    """(text, kind) for each part of a line. "Kubernetes is a bonus" is preferred
    even in a list of requirements. Doubt keeps a part required."""
    text = " ".join(text.split())
    if kind == "preferred":
        return [(text, kind)]

    def soft(part: str) -> bool:
        return bool(OPTIONAL.fullmatch(part)) and not DEMAND.search(part)

    parts: list[tuple[str, str]] = []
    for clause in CLAUSE.split(text):
        head, comma, tail = clause.rpartition(", ")
        if not soft(clause):
            # "Python required, Kubernetes a plus", "Python, ideally with Ray"
            if comma and soft(tail):
                parts += [(head, "required"), (tail, "preferred")]
            else:
                parts.append((clause, "required"))
        elif not comma or PLURAL.search(clause) or re.match(r"(?i)[a-z ]+:", clause):
            parts.append((clause, "preferred"))
        elif re.fullmatch(
            rf"(?i)(?:which )?(?:is |are |would be )?(?:{SOFT})\W*", tail
        ):
            # "Kubernetes, a plus"
            parts.append((clause, "required" if "," in head else "preferred"))
        elif soft(tail) and not re.match(r"(?i)(?:and|or)\b", tail):
            # In "Python, Kubernetes is a plus" only the last one is optional.
            parts += [(head, "required"), (tail, "preferred")]
        elif re.match(
            r"(?i)(?:bonus points|extra points|preferably|ideally)\b", clause
        ):
            parts.append((clause, "preferred"))
        else:
            parts.append((clause, "required"))
    if len({k for _, k in parts}) == 1:
        return [(text, parts[0][1])]
    return parts


def requirements(text: str, kind: str, skills: dict[str, str]) -> list[dict[str, Any]]:
    return [requirement(part, need, skills) for part, need in by_need(text, kind)]


def _blank() -> dict[str, Any]:
    names = [n for n in FIELDS if n not in ("requirements", "preferred")]
    return dict.fromkeys(names) | {
        "description": "",
        "source_name": "manual",
        "requirements": [],
    }


def _finish(
    raw: dict[str, str],
    job: dict[str, Any],
    label: str,
    regions: Sequence[Region],
    skills: Sequence[str],
) -> tuple[dict[str, Any], list[str]]:
    """Normalise the simple fields and say what could not be read."""
    warnings = []
    for name in (
        "title",
        "employer",
        "location",
        "compensation",
        "external_id",
        "eligibility_note",
        "source_name",
    ):
        value = " ".join(raw.get(name, "").split())[:300]
        if value:
            job[name] = value
    for name in ("title", "employer"):
        if not job[name]:
            warnings.append(f"{label}: {name} not found. Fill it in before saving.")
    if raw.get("source_url"):
        job["source_url"] = safe_url(raw["source_url"])
        if not job["source_url"]:
            warnings.append(f"{label}: the link is not a web address and was left out.")
    for name in ("posted_on", "closes_on"):
        job[name], unclear = parse_date(raw.get(name))
        if unclear:
            warnings.append(
                f'{label}: the date "{raw[name].strip()[:40]}" is unclear and was left out.'
            )
    job["work_mode"] = work_mode(raw.get("work_mode")) or work_mode(
        f"{job['location'] or ''} {job['title'] or ''}"
    )
    stated = raw.get("seniority") or job["title"] or ""
    if seniority_level(stated) is not None:
        job["seniority"] = next(
            w for w in re.findall(r"[a-z-]+", stated.lower()) if w in LADDER
        )
    else:
        warnings.append(f"{label}: no single seniority level is stated.")
    limits, _ = doubts(
        "\n".join(
            [
                job["location"] and f"Location: {job['location']}" or "",
                job["eligibility_note"] or "",
                job["description"],
                *(r["text"] for r in job["requirements"]),
            ]
        ),
        regions,
        skills=skills,
    )
    if limits:
        warnings.append(
            f'{label}: this may limit where or whom they hire, so read it yourself: "{limits[0][:200]}"'
        )
    if suspicious(job["description"] + " " + " ".join(raw.values())):
        warnings.append(
            f"{label}: the text contains instructions aimed at an AI. They are kept as text and ignored."
        )
    return job, warnings


def parse_text(
    text: str,
    skills: dict[str, str],
    label: str,
    regions: Sequence[Region] = (),
) -> tuple[dict, list[str]]:
    job = _blank()
    raw: dict[str, str] = {}
    section: str | None = None
    loose: list[str] = []
    for line in text.splitlines():
        value = line.strip().strip("#*").strip()
        if not value:
            continue
        bullet = BULLET.match(line)
        if bullet and section in ("required", "preferred"):
            job["requirements"] += requirements(bullet[1], section, skills)
            continue
        heading = value.rstrip(":")
        if not bullet and PREFERRED.match(heading) and ": " not in value:
            section = "preferred"
            continue
        if not bullet and REQUIRED.match(heading) and ": " not in value:
            section = "required"
            continue
        key, colon, rest = value.partition(":")
        name = LABELS.get(key.strip().lower()) if colon else None
        if name in ("requirements", "preferred") and rest.strip():
            kind = "required" if name == "requirements" else "preferred"
            for part in re.split(r"[;|]", rest):
                if part.strip():
                    job["requirements"] += requirements(part, kind, skills)
            continue
        if name and name not in SECTIONS and rest.strip():
            raw.setdefault(name, rest.strip())
            continue
        if not bullet:
            section = None
            loose.append(value)
    head = loose[0] if loose else ""
    found = re.fullmatch(r"(.{3,120}?)\s+(?:at|@)\s+(.{2,80})", head)
    if found and head[-1] not in ".!?":
        raw.setdefault("title", found[1])
        raw.setdefault("employer", found[2])
    elif head and len(head) <= 120 and head[-1] not in ".!?:":
        raw.setdefault("title", head)
    if "eligibility_note" not in raw:
        # Sentence by sentence: one pattern over the whole text takes minutes on
        # a long line.
        rule = next((x for x in re.split(r"[.\n]", text) if STATUS.search(x)), None)
        if rule:
            raw["eligibility_note"] = rule.strip(" -*•\t")
    job["description"] = text.strip()
    job["requirements"] = job["requirements"][:100]
    return _finish(raw, job, label, regions, list(skills))


def parse_csv(
    text: str, skills: dict[str, str], regions: Sequence[Region] = ()
) -> tuple[list[dict], list[str]]:
    reader = csv.reader(io.StringIO(text.lstrip("\ufeff")), strict=True)
    jobs: list[dict] = []
    warnings: list[str] = []
    try:
        header = [h.strip().lower() for h in next(reader, [])]
        names = [LABELS.get(h) for h in header]
        unknown = [h for h, n in zip(header, names, strict=True) if h and not n]
        if unknown:
            warnings.append("Columns not used: " + ", ".join(unknown)[:300])
        if "title" not in names:
            return [], [
                "The first row must name the columns, at least title and company."
            ]
        for cells in reader:
            if not any(c.strip() for c in cells):
                continue
            if len(jobs) == MAX_JOBS:
                warnings.append(f"Only the first {MAX_JOBS} rows were read.")
                break
            label = f"Job {len(jobs) + 1}"
            raw: dict[str, str] = {}
            for name, cell in zip(names, cells, strict=False):
                if name and cell.strip():
                    raw.setdefault(name, cell.strip())
            job = _blank()
            job["description"] = raw.pop("description", "")
            for name, kind in (
                ("requirements", "required"),
                ("preferred", "preferred"),
            ):
                job["requirements"] += [
                    item
                    for part in re.split(r"[;|\n]", raw.pop(name, ""))
                    if part.strip()
                    for item in requirements(part, kind, skills)
                ]
            if len(cells) != len(header):
                warnings.append(
                    f"{label}: the row does not have the same columns as the header."
                )
            job, more = _finish(raw, job, label, regions, list(skills))
            jobs.append(job)
            warnings += more
    except csv.Error as error:
        warnings.append(f"Line {reader.line_num} is not valid CSV: {error}.")
    return jobs, warnings


def same_listing(job: dict[str, Any]) -> tuple[str, str, str]:
    """Key for cautious duplicate warnings, not for refusing a listing."""

    def plain(value: str | None) -> str:
        return " ".join(re.findall(r"\w+", (value or "").lower()))

    employer = re.sub(r" (inc|ltd|llc|gmbh|limited|corp)$", "", plain(job["employer"]))
    return employer, plain(job["title"]), plain(job["location"])


def duplicates(jobs: list[dict], saved: list[dict]) -> list[dict[str, Any]]:
    """`saved` rows need id, title, employer, location, canonical_url, source_name, external_id."""

    def keys(job: dict[str, Any], url: str | None) -> list[tuple[str, Any]]:
        result: list[tuple[str, Any]] = []
        if job["external_id"]:
            result.append(
                (
                    "Same source and job ID",
                    (job["source_name"].lower(), job["external_id"]),
                )
            )
        if url:
            result.append(("Same link", url))
        if job["title"] and job["employer"]:
            result.append(("Same employer, title and location", same_listing(job)))
        return result

    seen: dict[tuple[str, Any], str | None] = {}
    for row in saved:
        for key in keys(row, row["canonical_url"]):
            seen.setdefault(key, str(row["id"]))
    found = []
    for index, job in enumerate(jobs):
        own = keys(job, canonical_url(job["source_url"]) if job["source_url"] else None)
        hit = next((k for k in own if k in seen), None)
        if hit:
            where = "" if seen[hit] else " as an earlier listing in this paste"
            found.append(
                {"index": index, "job_id": seen[hit], "reason": hit[0] + where}
            )
        for key in own:
            seen.setdefault(key, None)
    return found
