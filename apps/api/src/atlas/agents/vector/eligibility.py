"""May the owner work there? Decided only from wording that is clearly understood.

The listing is read sentence by sentence. A sentence that may restrict who can be
hired, and is not one of a few clear positive forms, is quoted to the owner. Any
such sentence makes the answer "unknown", whatever the location says.
"""

import re
import unicodedata
from collections.abc import Iterable, Mapping, Sequence
from functools import lru_cache
from typing import Any, Literal

from .places import AREAS, COUNTRIES, STATE_CODES, TOWNS

Status = Literal["ok", "fail", "unknown"]
Region = Mapping[str, Any]  # {region, status, ...} from the owner's profile

SPELLINGS = (
    ("us", "u.s.", "usa", "u.s.a.", "united states", "united states of america"),
    ("uk", "u.k.", "united kingdom"),
    ("eu", "european union"),
    ("uae", "united arab emirates"),
)
MODES = {
    "remote",
    "hybrid",
    "onsite",
    "on-site",
    "on site",
    "fully remote",
    "in office",
}

# The clear positive forms of contract v2.2. Do not add wording that needs judgement.
POSITIVE = (
    r"(?:(?:applicants |candidates |you )?must be )?"
    r"(?P<form>(?:open to candidates in|open to|based in|located in"
    r"|authori[sz]ed to work in|candidates in) )?"
    r"(?:the )?(?P<regions>{one}(?:(?:,? (?:or|and) (?:the )?|, |/){one})*)(?P<only> only)?"
)
LABEL = re.compile(
    r"^(?:(?P<place>(?:job |work |office )?locations?|place)"
    r"|eligibility|work authori[sz]ation)\s*:\s*",
    re.IGNORECASE,
)

# Words that by themselves are about where or whom an employer can hire.
ABOUT = re.compile(
    r"""\b(?:visas?|sponsor\w*|authori[sz]\w+|permits?|citizen\w*|resid(?:e|es|ing|ent|ents|ence|ency)|relocat\w*
    |nationals?|nationalit\w*|passports?|clearance|countr(?:y|ies)|territor\w*|continent\w*|subcontinent|jurisdiction\w*
    |geograph\w*|time[ -]?zones?|eligib\w*|ineligib\w*|right\ to\ work|work\ rights|working\ rights|payroll|itar
    |export\ control\w*|anywhere|everywhere|worldwide|overseas|abroad|offshore|onshore|exclud\w*|exclusion\w*|except\w*
    |restrict\w*|(?:based|located|situated|living|lives?|working|works?|work)\ (?:in|within|outside|from|out\ of|near)
    |remote(?:ly)?\ (?:from|within|in|outside|across|only)|(?:un)?available\ (?:in|to|for|from|within|outside)
    |(?:hired|employed|engaged|contracted|paid)\ (?:through|via|by|under)
    |open\ (?:only|to|in|for)|closed\ (?:to|in|for)|barred|prohibited|embargo\w*|sanction\w*|domicil\w*)\b""",
    re.IGNORECASE | re.VERBOSE,
)
# These are about hiring only together with a limit or a place.
HIRING = re.compile(
    r"""\b(?:hir(?:e|es|ed|ing)|recruit\w*|employ(?:s|ed|ing|ment)?|onboard\w*|applicants?|candidates?|applications?
    |apply|applies|applying|consider\w*|accept\w*|people|persons?|anyone|someone|somebody|nobody|everyone|staff|workers?
    |contractors?|freelancers?|talent|roles?|positions?|vacanc\w*|openings?|jobs?|opportunit\w*|contracts?|engage|entit\w*
    |offices?|locals?|locally|global(?:ly)?|international(?:ly)?|domestic\w*|foreign\w*|regions?|regional|locations?
    |remote|legal(?:ly)?|there|join\w*|prefer\w*|priorit\w*|based)\b""",
    re.IGNORECASE | re.VERBOSE,
)
LIMIT = re.compile(
    r"""\b(?:not|no|non|nor|neither|never|none|cannot|can't|only|solely|unable|unless|but|without|outside|inside|within
    |limit\w*|paus\w*|stopp?\w*|freez\w*|froz\w*|suspend\w*|hold|halt\w*|ceas\w*|declin\w*|reject\w*|refus\w*|avoid\w*
    |unavailable|must\ be|should\ be|need\ to\ be|needs\ to\ be|have\ to\ be|has\ to\ be|required\ to\ be|certain|selected
    |some|specific|following|other\ than|apart\ from|aside\ from|save\ for|minus|bar|lack\w*)\b|n't\b""",
    re.IGNORECASE | re.VERBOSE,
)
# "US" and "EU" only in capitals: "contact us" names no country.
SHORT = {"us", "uk", "eu", "uae"}


def _names(words: Iterable[str]) -> str:
    return "|".join(re.escape(w) for w in sorted(words, key=len, reverse=True))


@lru_cache(maxsize=64)
def _place_pattern(words: frozenset[str]) -> re.Pattern[str]:
    long = _names(w for w in words if w not in SHORT)
    short = _names(w.upper() for w in words if w in SHORT)
    options = [f"(?i:{long})"] if long else []
    options += [short] if short else []
    # "Indian" and "India-based" also name India.
    return re.compile(rf"(?<!\w)(?:{'|'.join(options)})(?:n|ns)?(?!\w)")


PLACE = _place_pattern(COUNTRIES | AREAS)


def flatten(text: str) -> str:
    """One spelling of quotes, dashes and spaces, without invisible characters."""
    text = unicodedata.normalize("NFKC", text)
    text = "".join(c for c in text if unicodedata.category(c) != "Cf")
    text = re.sub(r"[‘’ʼ`´]", "'", text)
    return " ".join(re.sub(r"[‐‑‒–—−]", "-", text).split())


def sentences(text: str) -> list[str]:
    """Sentences of a listing. An item below a heading is read with its heading,
    so that "Not available in:" also covers the lines under it."""
    result = []
    heading = ""
    for raw in text.splitlines():
        line = flatten(raw)
        bullet = re.match(r"(?:[-*•·]|\d{1,2}[.)])\s+", line)
        line = re.sub(r"^(?:[-*•·#>]+|\d{1,2}[.)])\s+", "", line).strip("* ")
        if not line:
            continue
        if line.endswith(":"):
            heading = line
            result.append(line)
            continue
        for part in re.split(r"(?<=[.!?;])\s+", line):
            result.append(f"{heading} {part}" if heading else part)
        if not bullet:
            heading = ""
    return result


def _known(regions: Sequence[Region]) -> dict[str, Region]:
    result: dict[str, Region] = {}
    for item in regions:
        name = flatten(item["region"]).lower()
        for spelling in next((s for s in SPELLINGS if name in s), (name,)):
            result[spelling] = item
    return result


def read_place(
    text: str, regions: Sequence[Region], own: Iterable[str] = ()
) -> list[Region] | None:
    """Regions named by a plain location such as "Berlin, Germany (hybrid)".
    None when any part of it is not a known place or way of working."""
    known = _known(regions)
    places = TOWNS | COUNTRIES | AREAS | {flatten(x).lower() for x in own}
    found: list[Region] = []
    parts = re.split(
        r"\s*[,;/|()]\s*|\s+-\s+|\s+(?:or|and)\s+", flatten(text).strip(" .")
    )
    for part in filter(None, parts):
        name = part.lower()
        if name in known:
            if known[name] not in found:
                found.append(known[name])
        elif name not in places and name not in MODES and part not in STATE_CODES:
            return None
    return found


def read_rule(text: str, regions: Sequence[Region]) -> tuple[list[Region], bool] | None:
    """(regions, stated as a rule) for a clear positive form, else None."""
    known = _known(regions)
    if not known:
        return None
    one = f"(?:{_names(known)})"
    flat = flatten(text)
    for value in (flat, flat.rstrip(".! ")):
        found = re.fullmatch(POSITIVE.replace("{one}", one), value, re.IGNORECASE)
        if found:
            names = re.findall(rf"(?<!\w){one}(?!\w)", found["regions"], re.IGNORECASE)
            unique = {id(known[n.lower()]): known[n.lower()] for n in names}
            return list(unique.values()), bool(found["form"] or found["only"])
    return None


def may_restrict(sentence: str, regions: Sequence[Region] = ()) -> bool:
    """Broad on purpose. A false alarm asks the owner to read one sentence."""
    if ABOUT.search(sentence):
        return True
    known = _known(regions)
    if known and _place_pattern(frozenset(known)).search(sentence):
        return True
    place = PLACE.search(sentence)
    hiring = HIRING.search(sentence)
    limit = LIMIT.search(sentence)
    return bool((hiring and (limit or place)) or (place and limit))


def doubts(
    text: str, regions: Sequence[Region] = (), own: Iterable[str] = ()
) -> tuple[list[str], list[Region]]:
    """(sentences the owner must read, regions named by clear rules)."""
    unclear: list[str] = []
    stated: list[Region] = []
    own = list(own)
    for sentence in sentences(text):
        # Every clear rule also names a region, so it passes this test.
        if not may_restrict(sentence, regions):
            continue
        label = LABEL.match(sentence)
        body = sentence[label.end() :] if label else sentence
        rule = read_rule(body, regions)
        if rule and (rule[1] or label and not label["place"]):
            stated += [r for r in rule[0] if r not in stated]
        elif read_place(body, regions, own) is None:
            unclear.append(sentence)
    return unclear, stated


def decide(
    regions: Sequence[Region],
    location: str | None,
    note: str | None,
    other_text: Sequence[str] = (),
    own: Sequence[str] = (),
) -> tuple[Status, str]:
    """`own` are the owner's locations, which count as known places."""

    def ask(quote: str) -> tuple[Status, str]:
        quote = " ".join(quote.split())[:200]
        return "unknown", f'Compare this with your profile yourself: "{quote}"'

    if not regions:
        return "unknown", "Your work eligibility is not filled in."
    found: list[Region] = []
    if note and note.strip():
        rule = read_rule(note, regions)
        if rule is None:
            return ask(note)
        found += rule[0]
    if location and location.strip():
        place = read_place(location, regions, own)
        if place is None:
            rule = read_rule(location, regions)
            if rule is None:
                return ask(location)
            place = rule[0]
        # A stated rule is more specific than the office.
        found = found or place
    for text in other_text:
        unclear, stated = doubts(text, regions, own)
        if unclear:
            return ask(unclear[0])
        found += [r for r in stated if r not in found]
    if not found:
        if location or note:
            return ask(note or location or "")
        return "unknown", "The listing gives no location or eligibility rule."
    names = ", ".join(r["region"] for r in found)
    states = {r["status"] for r in found}
    if states == {"yes"}:
        return "ok", f"Your profile says you can work in {names}."
    if states == {"no"}:
        return "fail", f"Your profile says you cannot work in {names}."
    return "unknown", f"Eligibility is not settled for: {names}."
