"""May the owner work there? Decided only from wording that is clearly understood.

The listing is read sentence by sentence. A sentence that may restrict who can be
hired, and is not one of a few clear positive forms, is quoted to the owner. Any
such sentence makes the answer "unknown", whatever the location says.
"""

import re
import unicodedata
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from functools import lru_cache
from typing import Any, Literal

from .places import AREAS, COUNTRIES, STATE_CODES, TOWNS
from .terms import fold, locate, options

Status = Literal["ok", "fail", "unknown"]
Region = Mapping[str, Any]  # {region, status, ...} from the owner's profile

SPELLINGS = (
    ("us", "u.s.", "usa", "u.s.a.", "united states", "united states of america"),
    ("uk", "u.k.", "united kingdom"),
    ("eu", "european union"),
    ("uae", "united arab emirates"),
)
LEVELS = {"intern", "junior", "mid", "senior", "staff", "lead", "principal"}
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
    re.VERBOSE,
)
# Legal status or permission limits wherever it stands.
LEGAL = re.compile(
    r"""\b(?:green[ -]?cards?|blue[ -]?cards?|gold(?:en)?\ (?:card|visa)|card[ -]?holders?|permanent\ (?:status|leave)
    |immigra\w*|naturali[sz]\w*|asylum|refugees?|settled\ status|leave\ to\ remain|stamp\ ?4|skilled\ worker|tier\ ?[25]
    |(?:work|employment|labou?r|residence|stay|entry|s|e)[ -](?:pass(?:es)?|papers|cards?|status|documents?)
    |(?:valid|right|correct|proper|legal|identity|immigration|travel)\ (?:papers|paperwork|documents?|documentation|id)
    |paperwork|h-?1-?b1?|h-?4|l-?1[ab]?|o-?1[ab]?|e-?3|f-?1|j-?1|tn\ status
    |permi(?:t|ts|tted|ssion|ssions)|entitle\w*|allowed\ to\ (?:work|live|stay|be)|lawful\w*|legally|legal\ (?:right|status|basis)
    |work\ (?:rights?|eligibility)|status\ in|social\ security|ssn|national\ insurance|tax\ (?:id|resid\w*|number)|aadhaar
    |citizen\w*|nationalit\w*|nationals?|national\ origin|passports?|dual\ national\w*|born\ in|native\ of|birth\ certificate
    |clearances?|cleared|clearable|top\ secret|ts/sci|polygraph|public\ trust|vett(?:ed|ing)
    |(?:background|criminal|police|security|government|reference|pre-employment)\ (?:\w+\ )?(?:checks?|screen\w*|records?|investigation\w*|certificate)
    |export[ -](?:control\w*|licen[cs]\w*|regulat\w*|restrict\w*|complian\w*)|deemed\ export|(?:us|u\.s\.|foreign)\ persons?)\b""",
    re.VERBOSE,
)
# Short forms, only in capitals: "opt" and "ear" are also words.
LEGAL_CODES = re.compile(
    r"\b(?:EAD|OPT|CPT|GC|USC|W-?2|C2C|ILR|PR|DBS|EAR|ITAR|SC|DV|OCI|PIO|ID)\b"
)
# Somebody has to do, have or be something.
OBLIGATION = re.compile(
    r"""\b(?:must|shall|should|need(?:s|ed)?\ to|(?:you|applicants?|candidates?|who)(?:'ll|\ will)?\ need|need\ you
    |ha(?:ve|s)\ to|required?|requires|requiring|obliged|obligat\w*|mandatory|essential|compulsory|necessary|prerequisites?
    |expect(?:ed|s)?\ to|only\ if|provided\ (?:that\ )?you|as\ long\ as\ you|on\ condition|conditional\w*|subject\ to
    |insist\w*|nothing\ less)\b""",
    re.VERBOSE,
)
# A plain section title is not a sentence about the applicant.
TITLE = re.compile(
    r"(?:(?:minimum|basic|key) )?(?:requirements|required|qualifications|must[- ]haves?|what you(?:'ll)? need|you have)"
    r"(?: skills| qualifications| experience)?: ?",
    re.IGNORECASE,
)
# Grammar of a sentence that asks for a skill. Words that could ask for anything
# else ("hold", "own", "here", "papers", "local") do not belong here.
ASKING = frozenset(
    [
        "not",
        "but",
        "preferred",
        "nice",
        "bonus",
        "optional",
        "a",
        "an",
        "and",
        "are",
        "as",
        "at",
        "also",
        "be",
        "both",
        "can",
        "candidate",
        "candidates",
        "applicant",
        "applicants",
        "comfortable",
        "commercial",
        "deep",
        "developer",
        "developers",
        "engineer",
        "engineers",
        "essential",
        "excellent",
        "experience",
        "experienced",
        "expertise",
        "familiar",
        "familiarity",
        "for",
        "good",
        "hands",
        "has",
        "have",
        "having",
        "if",
        "ideally",
        "in",
        "industry",
        "is",
        "it",
        "know",
        "knowledge",
        "knowing",
        "least",
        "level",
        "mandatory",
        "minimum",
        "more",
        "must",
        "need",
        "needs",
        "of",
        "on",
        "only",
        "or",
        "over",
        "plus",
        "practical",
        "production",
        "professional",
        "proficiency",
        "proficient",
        "programming",
        "proven",
        "required",
        "requires",
        "role",
        "should",
        "skill",
        "skilled",
        "skills",
        "solid",
        "some",
        "strong",
        "than",
        "the",
        "this",
        "to",
        "understand",
        "understanding",
        "use",
        "using",
        "very",
        "we",
        "well",
        "who",
        "will",
        "with",
        "work",
        "working",
        "write",
        "writing",
        "you",
        "your",
        "year",
        "years",
        "yrs",
        "month",
        "months",
    ]
)
# These are about hiring only together with a limit or a place.
HIRING = re.compile(
    r"""\b(?:hir(?:e|es|ed|ing)|recruit\w*|employ(?:s|ed|ing|ment)?|onboard\w*|applicants?|candidates?|applications?
    |apply|applies|applying|consider\w*|accept\w*|people|persons?|anyone|someone|somebody|nobody|everyone|staff|workers?
    |contractors?|freelancers?|talent|roles?|positions?|vacanc\w*|openings?|jobs?|opportunit\w*|contracts?|engage|entit\w*
    |offices?|locals?|locally|global(?:ly)?|international(?:ly)?|domestic\w*|foreign\w*|regions?|regional|locations?
    |remote|legal(?:ly)?|there|join\w*|prefer\w*|priorit\w*|based)\b""",
    re.VERBOSE,
)
LIMIT = re.compile(
    r"""\b(?:not|no|non|nor|neither|never|none|cannot|can't|only|solely|unable|unless|but|without|outside|inside|within
    |limit\w*|paus\w*|stopp?\w*|freez\w*|froz\w*|suspend\w*|hold|halt\w*|ceas\w*|declin\w*|reject\w*|refus\w*|avoid\w*
    |unavailable|must\ be|should\ be|need\ to\ be|needs\ to\ be|have\ to\ be|has\ to\ be|required\ to\ be|certain|selected
    |some|specific|following|other\ than|apart\ from|aside\ from|save\ for|minus|bar|lack\w*)\b|n't\b""",
    re.VERBOSE,
)
# "US" and "EU" only in capitals: "contact us" names no country.
SHORT = {"us", "uk", "eu", "uae"}


@dataclass(frozen=True)
class Places:
    """Finds names of places. "Indian" and "India-based" also name India."""

    long: re.Pattern[str] | None  # searched in folded text
    short: re.Pattern[str] | None  # only in capitals

    def named(self, sentence: str, folded: str) -> bool:
        return bool(
            (self.long and self.long.search(folded))
            or (self.short and self.short.search(sentence))
        )


@lru_cache(maxsize=64)
def _places(words: frozenset[str]) -> Places:
    def pattern(names: list[str]) -> re.Pattern[str] | None:
        if not names:
            return None
        return re.compile(rf"(?<!\w)(?:{options(names)})(?:n|ns)?(?!\w)")

    return Places(
        pattern([w for w in words if w not in SHORT]),
        pattern([w.upper() for w in words if w in SHORT]),
    )


PLACE = _places(COUNTRIES | AREAS)


def flatten(text: str) -> str:
    """One spelling of quotes, dashes and spaces, without invisible characters."""
    if text.isascii():  # nothing below but the backtick can apply
        return " ".join(text.replace("`", "'").split())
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
    one = f"(?:{options(known)})"
    flat = flatten(text)
    for value in (flat, flat.rstrip(".! ")):
        found = re.fullmatch(POSITIVE.replace("{one}", one), value, re.IGNORECASE)
        if found:
            names = re.findall(rf"(?<!\w){one}(?!\w)", found["regions"], re.IGNORECASE)
            named = [known.get(fold(n)) for n in names]
            if None in named:
                return None
            unique = {id(r): r for r in named if r}
            return list(unique.values()), bool(found["form"] or found["only"])
    return None


MODE_WORDS = re.compile(rf"\b(?:{options(MODES)}|remotely)\b")


def asks_for_skills_only(sentence: str, skills: Iterable[str] = ()) -> bool:
    """True when an obligation names known skills, amounts of experience, levels
    or ways of working, and not one word that could be anything else."""
    rest, known = [], 0
    end = 0
    for _, start, stop in locate(sentence, skills):
        if start >= end:
            rest.append(sentence[end:start])
            end = stop
            known += 1
    rest.append(sentence[end:])
    text = " ".join(rest).lower()
    text, modes = MODE_WORDS.subn(" ", text)
    text, amounts = re.subn(
        r"\b\d+(?:\s*-\s*\d+)?\+?\s*(?:years?|yrs?|months?)\b", " ", text
    )
    words = re.findall(r"[^\W_]+", text)
    levels = sum(w in LEVELS for w in words)
    return bool(known + modes + amounts + levels) and all(
        w in ASKING or w in LEVELS for w in words
    )


def may_restrict(
    sentence: str, own_places: Places | None = None, skills: Iterable[str] = ()
) -> bool:
    """Broad on purpose. A false alarm asks the owner to read one sentence.
    `own_places` finds the regions of the owner's profile."""
    # Searching lower-case text is several times faster than ignoring case.
    folded = fold(sentence)
    if LEGAL.search(folded) or LEGAL_CODES.search(sentence):
        return True
    title = TITLE.match(sentence)
    body = sentence[title.end() :] if title else sentence
    if OBLIGATION.search(fold(body) if title else folded):
        return not asks_for_skills_only(body, skills)
    if ABOUT.search(folded):
        return True
    if own_places and own_places.named(sentence, folded):
        return True
    # Any two of the three.
    place = PLACE.named(sentence, folded)
    hiring = HIRING.search(folded)
    if place and hiring:
        return True
    return bool((place or hiring) and LIMIT.search(folded))


def doubts(
    text: str,
    regions: Sequence[Region] = (),
    own: Iterable[str] = (),
    skills: Sequence[str] = (),
) -> tuple[list[str], list[Region]]:
    """(sentences the owner must read, regions named by clear rules)."""
    unclear: list[str] = []
    stated: list[Region] = []
    own = list(own)
    known = _known(regions)
    own_places = _places(frozenset(known)) if known else None
    for sentence in sentences(text):
        # Every clear rule also names a region, so it passes this test.
        if not may_restrict(sentence, own_places, skills):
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
    skills: Sequence[str] = (),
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
        unclear, stated = doubts(text, regions, own, skills)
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
