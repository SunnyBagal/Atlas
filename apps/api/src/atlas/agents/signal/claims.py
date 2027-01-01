"""Finds sentences that the owner must stand behind. Pure functions, no I/O.

It lists too much rather than too little: a listed sentence costs one click, a
missed one can publish something false. It never says that a claim is true. A
number that appears in a source only means that the number appears there.
"""

# ruff: noqa: SIM905 - word lists read better as text

import re
import unicodedata
from collections import Counter
from collections.abc import Iterator
from dataclasses import dataclass, replace
from difflib import SequenceMatcher
from typing import Literal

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


# Numbers

Key = tuple[float | str, str]


@dataclass(frozen=True)
class Number:
    """A value with its unit. `key` is None when the value is not clear."""

    text: str
    key: Key | None


ONES = {
    w: n
    for n, w in enumerate(
        "zero one two three four five six seven eight nine ten eleven twelve thirteen"
        " fourteen fifteen sixteen seventeen eighteen nineteen".split()
    )
}
TENS = {
    w: n * 10
    for n, w in enumerate(
        "twenty thirty forty fifty sixty seventy eighty ninety".split(), 2
    )
}
SCALES = {
    "hundred": 100,
    "thousand": 1000,
    "million": 10**6,
    "billion": 10**9,
    "trillion": 10**12,
}
TIMES = {
    "twice": 2,
    "double": 2,
    "doubled": 2,
    "doubles": 2,
    "doubling": 2,
    "triple": 3,
    "tripled": 3,
    "triples": 3,
    "tripling": 3,
    "quadruple": 4,
    "quadrupled": 4,
}
VAGUE = (
    "half halved halves halving quarter quarters thirds dozens hundreds thousands"
    " millions billions couple several lakh lakhs crore crores tenfold"
).split()
UNITS = {
    alias.replace("_", " "): name
    for name, aliases in {
        "%": "% \u066a percent pct percentage per_cent per-cent",
        "pp": "pp percentage_points percentage_point percent_points",
        "\u2030": "\u2030 \u0609 permille per_mille per_mil",
        "\u2031": "\u2031 \u060a bp bps basis_points basis_point",
        "x": "x × times fold",
        "ms": "ms millisecond milliseconds",
        "s": "s sec secs second seconds",
        "min": "min mins minute minutes",
        "h": "h hr hrs hour hours",
        "day": "day days",
        "week": "week weeks",
        "month": "month months",
        "year": "year years yr yrs",
        "kb": "kb",
        "mb": "mb",
        "gb": "gb",
        "tb": "tb",
        "usd": "$ usd dollar dollars",
        "inr": "₹ inr rupee rupees",
        "eur": "€ eur euro euros",
    }.items()
    for alias in aliases.split()
}
MAGNITUDE = {"k": 1e3, "m": 1e6, "bn": 1e9, "b": 1e9}
_UNIT = "|".join(sorted(map(re.escape, UNITS), key=len, reverse=True))
_WORD = "|".join([*ONES, *TENS, *SCALES, "dozen"])
_DASH = "-\u2010\u2012\u2013\u2212"
_DASHES = tuple(_DASH)
# Chinese and Japanese numerals are also parts of ordinary words, such as 一般, 万一
# and 十分. They count as a number only with a unit, a counter or several digits.
_ONE = "一二三四五六七八九〇零两兩壹贰貳叁參肆伍陆陸柒捌玖弐"
_TEN = "十百千万萬亿億兆拾佰仟廿卅"
_HAN = rf"""(?<![{_ONE}{_TEN}])(?!万一|萬一|五十嵐|八百屋|万年筆)(?:
    百分之\s?[{_ONE}{_TEN}]+
    |[{_ONE}{_TEN}]+(?=[^\S\n]?(?:(?:{_UNIT})(?![a-z])|\d))
    |[{_ONE}{_TEN}]+(?=[个個件人倍次名台円元块]|分[钟鐘間间]|小[时時]|ヶ月|か月|公)
    |(?![一百千万萬亿億兆]+(?![{_ONE}{_TEN}]))[{_ONE}{_TEN}]+(?=[年天秒周週歳岁])
    |(?=[{_TEN}]*[{_ONE}])(?=[{_ONE}]*[{_TEN}])[{_ONE}{_TEN}]{{2,}}
    |[{_ONE}]{{3,}})"""
IDENTIFIER = re.compile(
    r"\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b|\b[0-9a-f]{32,}\b", re.IGNORECASE
)
LINK = re.compile(r"https?://\S+", re.IGNORECASE)
# "fortyms", also when an invisible character stood between. "tens" is vague, like "dozens".
_GLUED = rf"(?=(?:{_UNIT})(?![a-z]))(?!s\b|fold)"
UNCLEAR = "\ue000"  # stands for a numeral whose value is not certain
TOKEN = re.compile(
    rf"""(?P<name>(?<![\w.])(?=[\w.-]{{0,60}}\d)[^\W\d_][\w]*(?:[-.]?\w+)*)
    |(?P<version>(?<![\w.])\d+(?:\.\d+){{2,}}(?!\w))
    |(?P<ordinal>(?<![\w.])\d+(?:st|nd|rd|th)\b)
    |(?P<sign>(?<![\w.)])[{_DASH}](?=(?:[$\u20b9\u20ac%\u066a]\s?)?[\d.]))?(?P<money>[$\u20b9\u20ac%\u066a])?\s?
      (?(money)(?P<minus>(?:(?<=[$\u20b9\u20ac])|(?<=[$\u20b9\u20ac]\s))[{_DASH}]\s?(?=[\d.]))?)
      (?P<digits>\d{{1,3}}(?:,\d{{2,3}})*,\d{{3}}(?!\d)(?:\.\d+)?|\d+(?:\.\d+)?|(?<!\w)\.\d+)
      (?:(?P<size>bn|[kmb])(?![a-z]))?
      (?:[\s-]?(?P<scale>{"|".join(SCALES)})(?:\b|{_GLUED}))?
      (?:(?:-(?=[a-z])|[^\S\n]?)(?P<unit>{_UNIT})(?![a-z])(?<![$\u20b9\u20ac](?=\d)))?
      (?P<tail>\w+)?
    |\b(?P<words>(?:{_WORD})(?:(?:-|\s+(?:and\s+)?)(?:{_WORD}))*)(?:\b|{_GLUED})(?:(?:-(?=[a-z])|[^\S\n]?)(?P<wunit>{_UNIT})(?![a-z]))?
    |\b(?P<times>{"|".join(TIMES)})\b
    |\b(?P<vague>{"|".join(VAGUE)}|(?!one|zero)(?:{_WORD})s)\b
    |(?P<unclear>{UNCLEAR}|{_HAN})""",
    re.IGNORECASE | re.VERBOSE,
)
# A spaced em dash separates clauses: "Built in 2026 \u2014 40% faster" is no range.
# A dash that starts a line is a list item.
RANGE = re.compile(
    rf"(?P<dash> ?(?:[{_DASH}~\u2192]|->) ?|[\u2014\u2015])"
    r"|\s*(?P<word>to|and|or|vs\.?|versus|from)\s*",
    re.IGNORECASE,
)
SPAN = re.compile(r"\b(?:from|between)\s+$", re.IGNORECASE)


def _words_value(text: str) -> float | None:
    """ "two hundred and five" is 205. None when the words do not form one value."""
    words = [w for w in re.split(r"[\s-]+", text.lower()) if w != "and"]
    total, current, last = 0.0, 0.0, 10.0**15
    for w in words:
        if w == "dozen":
            current, last = (current or 1) * 12, 1
        elif w in SCALES:
            if w == "hundred":
                current, last = (current or 1) * 100, 100
            else:
                total, current, last = (
                    total + (current or 1) * SCALES[w],
                    0,
                    SCALES[w],
                )
        else:
            n = ONES.get(w, TENS.get(w, 0))
            size = 1 if w in ONES and n < 10 else 10
            # "five ten" or "one two" are two values, not one.
            if size >= last:
                return None
            current, last = current + n, size
    return total + current


# A dash here may be a minus or only a dash: "changed by - 20%", "fell -forty percent".
MAYBE_MINUS = re.compile(
    rf"(?:\b(?:by|of|to|from|at|is|was)|=)\s+(?:[{_DASH}]\s+|[\u2014\u2015])$"
    rf"|\u2212\s+$|(?<![\w.)])[{_DASH}]$|[{_DASH}]{{2}}$",
    re.IGNORECASE,
)
MINUS_WORD = re.compile(r"\b(?:minus|negative)\s+$", re.IGNORECASE)
# Unicode's whole Default_Ignorable_Code_Point property, then control characters that
# are no space, the keycap mark and our own stand-in.
INVISIBLE = re.compile(
    "[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e"
    "\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\ufff8\U0001bca0-\U0001bca3"
    "\U0001d173-\U0001d17a\U000e0000-\U000e0fff"
    "\x00-\x08\x0e-\x1b\x7f-\x84\x86-\x9f\u20e3\ue000]"
)
SPACES = re.compile(r"[^\S\n\r\v\f\x85\u2028\u2029]+")


def _readable(text: str) -> tuple[str, list[str]]:
    """One way of writing for the same number, and the numerals that stay unclear."""
    text = INVISIBLE.sub("", LINK.sub(" ", IDENTIFIER.sub(" ", text)))
    unclear: list[str] = []
    odd = [c for c in set(text) if unicodedata.category(c) in ("Nl", "No")]
    circled = {
        c for c in odd if unicodedata.decomposition(c).startswith("<circle> 003")
    }
    for c in circled:
        text = text.replace(c, f" {unicodedata.normalize('NFKC', c)} ")
    if rest := "".join(re.escape(c) for c in odd if c not in circled):
        # Inside or after a word it belongs to the word: m\u00b2, CO\u2082.
        pattern = rf"(?<![\w.,])[\d.,]{{0,20}}[{rest}][\d{rest}]*"
        unclear = re.findall(pattern, text)
        text = re.sub(pattern, UNCLEAR, text)
    text = unicodedata.normalize("NFKC", text.replace("\u2044", "/"))
    text = text.translate({0x2044: "/", 0x066B: ".", 0x066C: ","})
    # An accent on a digit must not part it from its unit.
    marks = "".join(c for c in set(text) if unicodedata.category(c) in ("Mn", "Me"))
    if marks:
        text = re.sub(rf"(?<=\d)[{re.escape(marks)}]+", "", text)
    return SPACES.sub(" ", text), unclear


def numbers(text: str) -> list[Number]:
    """Every number in the text, by value. Links and long identifiers are skipped."""
    text, unclear = _readable(text)
    marks = iter(unclear)
    found: list[tuple[Number, int, int]] = []
    before_it: set[int] = set()  # numbers with the unit in front: "$50"
    for m in TOKEN.finditer(text):
        shown = next(marks) if m[0] == UNCLEAR else m[0].strip()
        key: Key | None = None
        start = m.end() - len(m[0].lstrip())
        sign = m["sign"]
        if sign and found and found[-1][2] == start:
            # "10%-20%": a dash directly between two numbers is a range.
            sign, start, shown = None, start + 1, shown[1:]
        if m["name"] or m["version"]:
            key = (shown.lower(), "name")
        elif m["ordinal"]:
            key = (float(re.sub(r"\D", "", shown)), "ordinal")
        elif m["digits"]:
            # "10m" may be minutes, metres or millions. Only "10M" is clear.
            if m["tail"] or m["size"] in ("m", "b"):
                key = (shown.lower(), "name")
            else:
                value = float(m["digits"].replace(",", ""))
                value *= MAGNITUDE.get((m["size"] or "").lower(), 1)
                value *= SCALES.get((m["scale"] or "").lower(), 1)
                unit = UNITS.get((m["money"] or m["unit"] or "").lower(), "")
                key = (round(-value if sign or m["minus"] else value, 9), unit)
        elif m["words"]:
            clear = _words_value(m["words"])
            if clear is not None:
                key = (clear, UNITS.get((m["wunit"] or "").lower(), ""))
        elif m["times"]:
            key = (float(TIMES[m["times"].lower()]), "x")
        amount = key[0] if key else None
        if key and isinstance(amount, (int, float)) and key[1] != "ordinal":
            before = text[max(0, start - 16) : start]
            gap = text[found[-1][2] : start] if found else "start"
            # "10 -20" may be a range or a negative number.
            unsure = before[-1:] in _DASHES if sign else (m["minus"] or "")[-1:] == " "
            if (
                unsure
                or (sign and not gap.strip())
                or (MAYBE_MINUS.search(before) and not RANGE.fullmatch(gap))
            ):
                key = None
            elif MINUS_WORD.search(before):
                key = (-amount, key[1])
        if m["money"]:
            before_it.add(len(found))
        found.append((Number(shown, key), start, m.end()))
    # "$50 to 100": the second number has the unit in front of the first.
    for i in range(len(found) - 1):
        (a, first, end), (b, start, stop) = found[i], found[i + 1]
        link = RANGE.fullmatch(text[end:start])
        if not (i in before_it and link and a.key and b.key and b.key[1] == ""):
            continue
        if (
            link["dash"]
            or SPAN.search(text[max(0, first - 16) : first])
            or not re.match(r"[\s-]*\w", text[stop : stop + 9])
        ):
            found[i + 1] = (Number(b.text, (b.key[0], a.key[1])), start, stop)
            before_it.add(i + 1)
        elif link["word"].lower() == "to":
            # "$50 to 100 users" is a price range or a gift to 100 users.
            found[i + 1] = (Number(b.text, None), start, stop)
    # "from 120 to 40 ms": the first number has the unit of the second.
    for i in range(len(found) - 2, -1, -1):
        (a, _, end), (b, start, _) = found[i], found[i + 1]
        if (
            a.key
            and b.key
            and a.key[1] == ""
            and b.key[1] not in ("", "name", "ordinal")
            and RANGE.fullmatch(text[end:start])
        ):
            found[i] = (Number(a.text, (a.key[0], b.key[1])), found[i][1], end)
    return [n for n, _, _ in found]


def missing_numbers(claim: str, sources: list[str]) -> list[str]:
    """Numbers of the claim that no source contains. Unclear ones are listed too."""
    known = {n.key for s in sources for n in numbers(s) if n.key}
    missing = [n.text for n in numbers(claim) if n.key is None or n.key not in known]
    return list(dict.fromkeys(missing))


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


def find_claims(text: str) -> list[Sentence]:
    return [s for s in sentences(text) if is_claim(s.text)]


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


def reconcile(old: list[Claim], blocks: list[tuple[str, str]]) -> list[Claim]:
    """Claims of the new text. `blocks` is (id, text) in order.

    The same sentence keeps its state, wherever it moved. A changed sentence keeps
    its claim but is stale. A sentence that no longer claims anything is reworded.
    """
    fresh = _listed(old, blocks)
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
    plain = Counter(
        (b, s.text) for b, t in blocks for s in sentences(t) if not is_claim(s.text)
    )
    return done + list(_reworded(left, plain))


def _listed(old: list[Claim], blocks: list[tuple[str, str]]) -> list[Claim]:
    """Sentences that the code finds, and those that the owner listed, in order."""
    found = [(b, s.text, is_claim(s.text)) for b, t in blocks for s in sentences(t)]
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
