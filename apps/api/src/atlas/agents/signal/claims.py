"""Finds sentences that the owner must stand behind. Pure functions, no I/O.

It lists too much rather than too little: a listed sentence costs one click, a
missed one can publish something false. It never says that a claim is true. A
number that appears in a source only means that the number appears there.
"""

import re
import unicodedata
from collections import Counter
from collections.abc import Collection, Iterator
from dataclasses import dataclass, replace
from difflib import SequenceMatcher
from typing import Literal

from atlas.core.numbers import LINK, missing_numbers, numbers

__all__ = ["missing_numbers", "numbers"]

Status = Literal["open", "confirmed", "reworded", "stale"]


@dataclass(frozen=True)
class Sentence:
    text: str
    start: int
    end: int


ABBREVIATION = re.compile(
    r"(?:\b(?:e\.g|i\.e|vs|approx|ca|no|fig|dr|mr|ms|mrs|st|etc|cf)|\b[A-Z])\.$",
    re.IGNORECASE,
)
BOUNDARY = re.compile(
    r"(?<![.!?\u2026])[.!?\u2026]+[\"'\u201d\u2019)\]]*(?=\s|$)|[\u3002\uff01\uff1f\u0964]+|[\r\n]+"
)


def sentences(text: str) -> list[Sentence]:
    """Sentences and lines with their place in the text."""
    found, at = [], 0

    def add(start: int, end: int) -> None:
        part = text[start:end]
        if part.strip():
            left = start + len(part) - len(part.lstrip())
            found.append(Sentence(part.strip(), left, left + len(part.strip())))

    for m in BOUNDARY.finditer(text):
        if m[0] == "." and ABBREVIATION.search(text[at : m.end()]):
            rest = text[m.end() :].lstrip()
            # "approx. 40" goes on. "etc. Then" may end, so only a small letter
            # or a digit continues the sentence.
            if rest[:1].islower() or rest[:1].isdigit():
                continue
        add(at, m.end())
        at = m.end()
    add(at, len(text))
    return found


# What makes a sentence a claim


def _any(words: str) -> re.Pattern[str]:
    return re.compile(rf"(?<!\w)(?:{'|'.join(words.split())})(?!\w)", re.IGNORECASE)


COMPARISON = _any(
    r"than versus vs compared comparable unlike beats? beat beaten outperform\w* exceed\w* surpass\w*"
    r" more less fewer better worse faster slower cheaper smaller larger bigger greater higher lower"
    r" longer shorter easier harder simpler stronger weaker earlier later safer cleaner similar same equal\w*"
    r" twice half double\w* triple\w* improv\w* state-of-the-art sota"
)
SUPERLATIVE = re.compile(
    r"(?<!\w)(?:most|least|best|worst|top|leading|unique|unmatched|unprecedented|perfect\w*"
    r"|(?!(?:test|rest|west|guest|request|suggest|interest|forest|invest|honest|quest|nest|harvest"
    r"|protest|contest|digest|manifest|modest|arrest|chest|pest|priest|ingest|backtest|unrest|pretest|retest|east|protest|inquest|conquest|behest|dishonest)(?!\w))\w{2,}est)(?!\w)",
    re.IGNORECASE,
)
ABSOLUTE = _any(
    r"first last only never always every everyone everybody everything all none nobody no-one nothing any anyone"
    r" ever entirely completely fully totally exactly guarantee\w* impossible proven cannot can't must"
    r" without second third fourth fifth sixth seventh eighth ninth tenth both neither each whole"
)
RESULT = _any(
    r"results? achiev\w* increas\w* decreas\w* reduc\w* cuts? cutting dropp\w* drops? grew grow\w* gain\w* los[te]\w*"
    r" won wins? pass(?:ed|es)? fail\w* fix(?:ed|es)? solv\w* works? worked show(?:s|ed|n)? prov(?:e|es|ed)"
    r" found finds? demonstrat\w* launch\w* ship(?:ped|s)? releas\w* sav(?:e|es|ed|ing) reach\w* hit hits"
    r" caus\w* leads? led because accura\w* latency throughput score[sd]? benchmark\w* speed\w* percent\w*"
    r" users? customers? revenue downloads? stars? trusted used adopted award\w* accepted hired raised"
    r" remov\w* eliminat\w* prevent\w* halv\w* detect\w* catch\w* caught"
)
PERSON = _any(
    r"i i'm i've i'd i'll im ive me my mine myself we we're we've we'd we'll us our ours ourselves"
)
# "Built a parser": in posts the "I" is often left out.
DID = re.compile(
    r"^\W*(?:(?:just|finally|today|yesterday|recently|also|then|so|and|but)\W+)*"
    r"(?:\w+ed|built|wrote|made|ran|got|did|taught|sold|spent|went|gave|took|began|became|broke|brought|bought"
    r"|came|chose|cut|drew|found|had|held|kept|knew|learnt|led|left|lost|met|paid|put|read|rebuilt|rewrote"
    r"|said|saw|sent|set|shipped|showed|spoke|stood|thought|threw|told|understood|won)(?!\w)",
    re.IGNORECASE,
)


def is_claim(sentence: str) -> bool:
    text = sentence.replace("\u2019", "'")
    bare = LINK.sub(" ", text)
    if not re.search(r"\w", bare):
        return False
    return bool(
        numbers(bare)
        or any(unicodedata.category(c) in ("Nd", "Nl", "No") for c in bare)
        or any(
            p.search(bare)
            for p in (COMPARISON, SUPERLATIVE, ABSOLUTE, RESULT, PERSON, DID)
        )
    )


def holds_fact(sentence: str) -> bool:
    """Something to write about. "This surprised me" is a statement, but no fact."""
    bare = LINK.sub(" ", sentence.replace("\u2019", "'"))
    return bool(
        numbers(bare)
        or any(p.search(bare) for p in (COMPARISON, SUPERLATIVE, RESULT, DID))
    )


def _judged(text: str, named: Collection[str]) -> list[tuple[Sentence, bool]]:
    """Each sentence, and whether it is a claim. `named` holds the exact notes that
    name a source, such as "(Source: Docs)". Any other text in brackets counts."""
    spans = [
        (m.start(), m.end())
        for note in named
        if note in text
        for m in re.finditer(re.escape(note), text)
    ]
    return [
        (
            s,
            is_claim(s.text)
            and not any(low <= s.start and s.end <= high for low, high in spans),
        )
        for s in sentences(text)
    ]


def find_claims(text: str, named: Collection[str] = ()) -> list[Sentence]:
    return [s for s, claim in _judged(text, named) if claim]


# Keeping claims through an edit


@dataclass(frozen=True)
class Claim:
    block_id: str
    text: str
    status: Status = "open"
    id: str | None = None  # None for a claim that is not stored yet
    by_owner: bool = False  # the owner listed a sentence that the code did not


ALIKE = 0.5
MOST_PAIRS = 20_000


def _alike(a: str, b: str) -> float:
    a, b = a.casefold()[:400], b.casefold()[:400]
    matcher = SequenceMatcher(None, a, b, autojunk=False)
    if matcher.real_quick_ratio() < ALIKE or matcher.quick_ratio() < ALIKE:
        return 0
    return matcher.ratio()


def reconcile(
    old: list[Claim], blocks: list[tuple[str, str]], named: Collection[str] = ()
) -> list[Claim]:
    """Claims of the new text. `blocks` is (id, text) in order.

    The same sentence keeps its state, wherever it moved. A changed sentence keeps
    its claim but is stale. A sentence that no longer claims anything is reworded.
    """
    judged = [(b, s.text, claim) for b, t in blocks for s, claim in _judged(t, named)]
    fresh = _listed(old, judged)
    left = list(old)
    result: list[Claim | None] = [None] * len(fresh)

    def take(i: int, match: Claim, status: Status) -> None:
        left.remove(match)
        result[i] = replace(
            match, block_id=fresh[i].block_id, text=fresh[i].text, status=status
        )

    for same_block in (True, False):
        known: dict[tuple[str, str], list[Claim]] = {}
        for c in left:
            known.setdefault((c.block_id if same_block else "", c.text), []).append(c)
        for i, new in enumerate(fresh):
            match = known.get((new.block_id if same_block else "", new.text))
            if result[i] is None and match:
                c = match.pop(0)
                # It was away in between, so it is looked at again.
                take(i, c, "stale" if c.status == "reworded" else c.status)
    # Comparing everything with everything is only worth it for normal texts.
    if len(left) * result.count(None) > MOST_PAIRS:
        left = [c for c in left if c.status == "reworded"]
    for same_block in (True, False):
        pairs = sorted(
            (
                (-score, i, k)
                for i, new in enumerate(fresh)
                if result[i] is None
                for k, c in enumerate(left)
                if c.status != "reworded"
                and (c.block_id == new.block_id) == same_block
                and (score := _alike(c.text, new.text)) >= ALIKE
            ),
        )
        pool = list(left)
        for _, i, k in pairs:
            if result[i] is None and pool[k] in left:
                take(i, pool[k], "stale")
    done = [r or f for r, f in zip(result, fresh, strict=True)]
    plain = Counter((b, text) for b, text, claim in judged if not claim)
    return done + list(_reworded(left, plain))


def _listed(old: list[Claim], judged: list[tuple[str, str, bool]]) -> list[Claim]:
    """Sentences that the code finds, and those that the owner listed, in order."""
    found = list(judged)
    for c in [c for c in old if c.by_owner]:
        # The owner called it a statement, so a changed one is still a statement.
        free = [i for i, (_, _, listed) in enumerate(found) if not listed]
        best = max(
            free[:MOST_PAIRS],
            key=lambda i: (_alike(c.text, found[i][1]), found[i][0] == c.block_id),
            default=None,
        )
        if best is not None and _alike(c.text, found[best][1]) >= ALIKE:
            found[best] = (found[best][0], found[best][1], True)
    return [Claim(b, text) for b, text, listed in found if listed]


def unlisted(text: str, listed: set[str]) -> list[Sentence]:
    """Sentences that nobody checked. They are shown as such, never as verified."""
    return [
        s for s in sentences(text) if re.search(r"\w", s.text) and s.text not in listed
    ]


def _reworded(left: list[Claim], plain: Counter[tuple[str, str]]) -> Iterator[Claim]:
    for c in left:
        for (block, text), free in plain.items():
            if free and block == c.block_id and _alike(c.text, text) >= ALIKE:
                plain[block, text] -= 1
                yield replace(c, status="reworded")
                break
