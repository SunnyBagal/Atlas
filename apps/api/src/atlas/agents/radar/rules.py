"""Estimates, warnings and the limits of what a memo may say. Pure functions."""

import re
from dataclasses import dataclass
from datetime import date
from decimal import ROUND_CEILING, Decimal
from typing import Any, Literal

from atlas.core.numbers import numbers

STALE_SNAPSHOT = 90
STALE_FEEDBACK = 365
Verdict = Literal["pays_back", "uncertain", "never"]


def too_old(on: date | None, today: date, days: int) -> bool | None:
    return None if on is None else (today - on).days > days


# Hours


@dataclass(frozen=True)
class Range:
    low: float
    high: float


@dataclass(frozen=True)
class Estimate:
    net_low: float
    net_high: float
    weeks_low: float | None
    weeks_high: float | None
    verdict: Verdict
    within_ceiling: bool | None
    text: str


def _d(x: float) -> Decimal:
    return Decimal(str(x))


def _weeks(hours: Decimal, net: Decimal) -> float:
    return float((hours / net).quantize(Decimal("0.1"), ROUND_CEILING))


def estimate(
    build: Range, saved: Range, upkeep: Range, ceiling: float | None
) -> Estimate:
    low, high = _d(saved.low) - _d(upkeep.high), _d(saved.high) - _d(upkeep.low)
    weeks_low = _weeks(_d(build.low), high) if high > 0 else None
    weeks_high = _weeks(_d(build.high), low) if low > 0 else None
    verdict: Verdict = (
        "never" if high <= 0 else "uncertain" if low <= 0 else "pays_back"
    )
    within: bool | None = None
    if ceiling is not None:
        if build.high <= ceiling:
            within = True
        elif build.low > ceiling:
            within = False
    if high == low == 0 or (high <= 0 and high == 0):
        text = "At best it saves as much time as it costs. It never pays back the hours to build it."
    elif verdict == "never":
        text = "Upkeep takes more time than it saves. It never pays back the hours to build it."
    elif verdict == "uncertain":
        text = (
            f"At best it pays back after {weeks_low:g} weeks. At worst it never does."
        )
    elif weeks_low == weeks_high:
        text = f"It pays back after {weeks_low:g} weeks."
    else:
        text = f"It pays back after {weeks_low:g} to {weeks_high:g} weeks."
    if within is False:
        text += " Building takes longer than your limit."
    elif within is None and ceiling is not None:
        text += " Building may take longer than your limit."
    return Estimate(
        float(low), float(high), weeks_low, weeks_high, verdict, within, text
    )


# What counts cannot show

_PEOPLE = r"(?:users?|people|persons?|developers?|customers?|teams?|companies|buyers?|students?|owners?|consumers?|businesses|creators?|writers?|engineers?|the\smarket)"
_MONEY = r"(?:(?:[$\u20ac\u20b9\u00a3]|USD|EUR|INR)\s?\d[\d.,]*\s?(?:k|m|b|bn|thousand|million|billion|trillion|crore|lakh)?\b|(?<![\d.,])\d[\d.,]*\s?(?:million|billion|trillion|crore|lakh)\b)"
DEMAND = re.compile(
    rf"""\bmarket[ -](?:size|share|cap\w*|potential|demand|leader\w*)\b|\baddressable\b|\bTAM\b
    |{_MONEY}[\w\s-]{{0,30}}\b(?:market|industry|opportunity)\b
    |\b(?:market|industry|opportunity)\b[\w\s]{{0,30}}{_MONEY}
    |\b(?:huge|large|big|massive|growing|enormous|sizable|sizeable)\s(?:\w+\s){{0,2}}(?:market|opportunity)\b
    |(?:%|\bpercent|\bper\scent|\bpct)\s(?:of\s)?(?:all\s|the\s|our\s|potential\s|target\s|these\s|most\s){{0,3}}(?:\w+\s){{0,2}}{_PEOPLE}\b
    |\b(?:most|the\smajority\sof|majority\sof|nearly\sall|almost\sall|half\sof|half\sthe|every|all|everyone|everybody
       |one\sin\s\w+|\d+\sin\s\d+|thousands\sof|millions\sof|hundreds\sof)\b\s?(?:the\s|our\s|potential\s){{0,2}}(?:\w+\s){{0,2}}
       (?:{_PEOPLE}\b|(?:wants?|needs?|would|will)\b)
    |\bwilling(?:ness)?\sto\s(?:pay|buy|spend)\b
    |(?<!\bi\s)(?<!\bwe\s)(?<!\bi)(?<!\bwe)\b(?:would|will|'ll|'d|happily|gladly|ready\sto|wants?\sto|going\sto)\s(?:\w+\s){{0,2}}(?:pay|buy|purchase|subscribe)\b
    |\b(?:strong|high|huge|clear|proven|real|massive|growing|big|obvious|validated|widespread)\s(?:\w+\s)?demand\b
    |\bdemand\s(?:is|exists|looks|has\sbeen)\b(?!\s(?:low|weak|absent))""",
    re.IGNORECASE | re.VERBOSE,
)
# Denying a doubt is being sure: "no doubt", "nobody doubts", "can't be denied".
_SURE = re.compile(
    r"(?:\b(?:no|not|never|nobody|none|nothing|without|cannot|beyond|hardly|few|little)\b|n't\b)"
    r"(?:\s(?!and\b|but\b|or\b)\w+){0,2}?\s(?:doubt\w*|question\w*|den(?:y|ies|ied|ying)|disput\w*)\b"
    r"|\b(?:no|not|never)\s(?:only|just|merely)\b|\bundoubted\w*",
    re.IGNORECASE,
)
DENIES = re.compile(
    r"\b(?:not|no|never|nobody|none|nothing|neither|nor|without|cannot|unknown|unclear|unproven|untested|unsure|uncertain"
    r"|unsupported|lacks?|missing|doubt\w*|too early)\b|n't\b",
    re.IGNORECASE,
)
DOUBTS = re.compile(
    r"\b(?:if|whether|might|may|could|maybe|perhaps|possibly|guess\w*|assum\w+|hypothes\w+|test|ask|find out|suppose)\b|\?",
    re.IGNORECASE,
)
SENTENCE = re.compile(r"[^.!?\n]*(?:[.!?](?!\s|$)[^.!?\n]*)*[.!?\n]*")
# What people are ready to spend is money. "They spend less time" is no such claim.
SPENDS = re.compile(
    rf"\b(?:would|will|'ll|ready\sto|wants?\sto|going\sto|happily|gladly|willing\sto)\s(?:\w+\s){{0,2}}spend\s(?:\w+\s){{0,2}}(?:{_MONEY}|money\b)",
    re.IGNORECASE,
)
# A new statement after "and": the "no" before it does not deny it.
AND = re.compile(r"\b(?:and|so|because|therefore|while)\b", re.IGNORECASE)
# These deny or doubt everything that follows: "no evidence that they want it and would pay".
OPEN = re.compile(
    r"\b(?:no|not|without|cannot|little|lacks?|missing)\b(?:\s\w+){0,3}?\s(?:evidence|proof|know\w*|sure|clear|data|signs?|signal"
    r"|show\w*|claim\w*|prove\w*|support\w*|believe|think|tell|assume|say)\b"
    r"|n't\b(?:\s\w+){0,2}?\s?(?:know|show|claim|prove|support|believe|think|tell|assume|say|sure|clear)\b"
    r"|\b(?:nobody|none|neither|nor|unknown|unclear|unproven|untested|unsure|uncertain|doubt\w*)\b|\bno one\b",
    re.IGNORECASE,
)
CLAUSE = re.compile(
    r"[;:,\u2014]\s|\s-\s|\b(?:but|however|yet|though|although|still)\b", re.IGNORECASE
)


def _claims(clause: str, question: bool) -> bool:
    """Whether a part of the clause states demand that nothing in it denies or doubts."""
    denied = doubted = False
    for part in AND.split(clause):
        denied = denied or bool(OPEN.search(part))
        doubted = doubted or question or bool(DOUBTS.search(part))
        if not (DEMAND.search(part) or SPENDS.search(part)):
            continue
        if denied or DENIES.search(part) or doubted and not numbers(part):
            continue
        return True
    return False


def unsupported_demand(text: str) -> list[str]:
    """Sentences that state a market size, a share or that people would pay.

    Denying or doubting one is fine, but the doubt must be in the same clause, and a
    figure for a market or a share needs a denial: "could be a $5B market" states $5B.
    """
    text = text.replace("\u2019", "'")
    found = []
    for sentence in (m[0].strip() for m in SENTENCE.finditer(text)):
        question = sentence.endswith("?")
        for clause in CLAUSE.split(sentence):
            if _claims(_SURE.sub(" ", clause), question):
                found.append(sentence)
                break
    return found


ABSENT = re.compile(
    r"\b(?:no|not|none|never|without|cannot|unavailable|unsupported|excluded|excludes|discontinued|removed|retired"
    r"|lacks?|missing|deprecated|neither|nor)\b|n['\u2019]t\b|\bonly (?:on|in|for|available|with)\b|\u2717|\u2718|\u274c",
    re.IGNORECASE,
)


# Words that deny something else, and so praise: "no other tool", "not only".
PRAISE = re.compile(
    r"\b(?:no|not|none|nothing|never|without|cannot|n't)\s(?:\w+\s)?(?:other|others|else|only|just|merely|limits?|limited|restrictions?"
    r"|need|needed|worry|worries|hassle|problems?|catch|lose|loses|losing|lost|miss|misses|missing|beat|beaten|matched)\b"
    r"|\bno one else\b|n['\u2019]t\s(?:\w+\s)?(?:need|worry|lose|miss|beat|only|just)\b",
    re.IGNORECASE,
)


# A page that leaves something out has not said that it is absent.
SILENT = re.compile(
    r"\b(?:not|never|cannot|n't)\s(?:\w+\s){0,2}?(?:stated?|mention(?:ed)?|list(?:ed)?|specif(?:y|ied)|document(?:ed)?|describe[ds]?"
    r"|disclosed?|indicated?|say|said|clear|known|shown|tell|explain(?:ed)?|find|found)\b"
    r"|n't\s(?:\w+\s){0,2}?(?:state|mention|list|specify|document|describe|disclose|indicate|say|tell|explain|find)\b"
    r"|\b(?:no|without|missing|lacks?)\s(?:\w+\s)?(?:mention|information|info|details?|word|data|documentation|statement|answer)\b",
    re.IGNORECASE,
)


def states_absence(quote: str) -> bool:
    """ "Not available" needs words that say so. Silence in a page says nothing."""
    # A question states nothing: "No internet? No problem."
    said = re.sub(r"[^.!?\n]*\?", " ", quote)
    return bool(ABSENT.search(PRAISE.sub(" ", SILENT.sub(" ", said))))


# Warnings


def decision_warnings(d: dict[str, Any], today: date) -> list[dict[str, str]]:
    found: list[dict[str, str]] = []

    def add(kind: str, text: str) -> None:
        found.append({"kind": kind, "text": text})

    if d["marked_changes"]:
        add("change", "You marked a change that affects this decision")
    if d["status"] != "decided" and d["decide_by"] and d["decide_by"] < today:
        add("overdue", "The date to decide has passed")
    if d["strengths"]:
        if not {"observed", "independent"} & set(d["strengths"]):
            add("weak_evidence", "All evidence is from vendors or is a guess")
        if len(set(d["sides"]) - {"neutral"}) == 1:
            side = "for" if "for" in d["sides"] else "against"
            add("one_sided", f"All evidence is {side} building")
    e = d["estimate"]
    if e and e["verdict"] == "never":
        add("never_pays_back", "By your estimate it never pays back the hours")
    if e and e["within_ceiling"] is False:
        add("over_ceiling", "By your estimate building takes longer than your limit")
    if d["running_trials"] > 1:
        add("trials", f"{d['running_trials']} trials run at the same time")
    return found


def feedback_notes(
    items: list[dict[str, Any]], origins: int, known_group: bool
) -> list[str]:
    """What these records cannot show."""
    if not items:
        return []
    notes = [
        "These are people who wrote something, not a sample. The count does not show how many want it or would pay."
    ]
    if origins < len(items):
        notes.append(
            f"{len(items)} records come from {origins} origins. Copies count once."
        )
    sources = {i["source"].casefold() for i in items}
    if len(sources) == 1 and len(items) > 1:
        notes.append("All records come from one source.")
    if not any(i["counterexample"] for i in items):
        notes.append("No counterexample is recorded.")
    old = sum(i["stale"] is True for i in items)
    undated = sum(i["stale"] is None for i in items)
    if old:
        notes.append(f"{old} {'is' if old == 1 else 'are'} older than a year.")
    if undated:
        notes.append(f"{undated} {'has' if undated == 1 else 'have'} no date.")
    if not known_group:
        notes.append("It is not known how many people were asked.")
    return notes
