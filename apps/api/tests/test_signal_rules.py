"""SIGNAL's pure rules. All texts are synthetic. No database."""

import json
import random
import time
import unicodedata
from datetime import date
from pathlib import Path

import pytest

from atlas.agents.signal import claims, counting, flags, links, metrics, voice, writing
from atlas.agents.signal.claims import Claim
from atlas.agents.signal.writing import Hook, Part
from atlas.core import numbers as number_rules

CASES = json.loads((Path(__file__).parent / "counting_cases.json").read_text())


@pytest.mark.parametrize("case", CASES, ids=lambda c: c["why"][:50])
def test_counting_examples(case):
    assert counting.measure(case["text"]) == (case["used"], case["certain"])


def test_limit():
    assert not counting.count("a" * 280, 280).over
    assert counting.count("a" * 281, 280).over
    assert counting.count("a" * 281, 281) == counting.Count(281, 281, False, True)
    long = counting.count("a" * 5000, None)
    assert (long.used, long.limit, long.over, long.certain) == (5000, None, False, True)


def test_decomposed_text_never_counts_less_certainly():
    assert counting.measure("e\u0301" * 280) == (280, True)


# Claims


@pytest.mark.parametrize(
    "text",
    [
        "It is 40% faster.",
        "We tried three models.",
        "It took one day.",
        "Accuracy went up.",
        "This is the fastest parser.",
        "Nobody has done this before.",
        "It always works.",
        "I built a parser.",
        "Built a parser.",
        "Just shipped the new page.",
        "Our tests pass.",
        "I\u2019m the author.",
        "It beats the baseline.",
        "Half of the cases fail.",
        "My first patent.",
        "Seventeen engineers use it.",
        "\u0967\u0966 cases",
        "\u00bd of the cases",
        "Twice as quick.",
        "Trained on H100.",
    ],
)
def test_statements_are_listed(text):
    assert claims.is_claim(text)


@pytest.mark.parametrize(
    "text",
    [
        "Hello there.",
        "Why does this matter?",
        "The test is in the forest.",
        "https://example.com/1234",
        "\U0001f389",
        "",
    ],
)
def test_plain_sentences_are_not_listed(text):
    assert not claims.is_claim(text)


@pytest.mark.parametrize(
    "a,b",
    [
        ("1,000", "1000"),
        ("40%", "40 %"),
        ("40%", "forty percent"),
        ("forty", "40"),
        ("twenty-five", "25"),
        ("two hundred and five", "205"),
        ("3 million", "3,000,000"),
        ("5k", "5000"),
        ("1,00,000", "100000"),
        ("2x", "twice"),
        ("40 ms", "40 milliseconds"),
        ("$5", "5 dollars"),
        ("12.50", "12.5"),
        ("\uff14\uff10", "40"),
        ("GPT-4", "gpt-4"),
        ("a dozen", "12"),
        ("10 - 20%", "10% to 20%"),
        ("10 \u2013 20 %", "10-20%"),
        ("10 \u2212 20%", "10-20%"),
        ("120 - 40 ms", "from 120 ms to 40 ms"),
        ("2026 - 2027", "2026 and 2027"),
        ("ten - twenty percent", "10-20%"),
        ("$10 - $20", "$10 to $20"),
        ("changed by -20%", "changed by \u221220%"),
        ("changed by \u201320%", "minus 20 percent"),
        ("\u0664\u0660\u066a", "40%"),
        ("\u0664\u066b\u0665\u066a", "4.5%"),
        ("\uff14\uff10\uff05", "40\ufe6a"),
        ("%40", "40%"),
        ("40  %", "40%"),
        ("40\u200f%", "40%"),
        ("40 per cent", "40%"),
        ("5\u2030", "5 per mille"),
        ("\u2463x", "4x"),
    ],
)
def test_equal_numbers(a, b):
    assert claims.missing_numbers(a, [b]) == claims.missing_numbers(b, [a]) == []


@pytest.mark.parametrize(
    "claim,source,missing",
    [
        ("It is 50% faster", "40% faster", ["50%"]),
        ("40% of cases", "40 cases", ["40%"]),
        ("40 seconds", "40 ms", ["40 seconds"]),
        ("5%", "-5%", ["5%"]),
        ("1000", "100", ["1000"]),
        ("1.5", "15", ["1.5"]),
        ("10m users", "10m users", []),
        ("10m users", "10,000,000 users", ["10m"]),
        ("dozens of users", "24 users", ["dozens"]),
        ("dozens of users", "dozens of users", ["dozens"]),
        ("half the time", "0.5", ["half"]),
        ("three runs and 9 seeds", "3 runs", ["9"]),
        ("GPT-4", "GPT-5, 4 runs", ["GPT-4"]),
        (
            "4021 rows",
            "run 3f2a1b4c-4021-4021-8021-123456789012",
            ["4021"],
        ),
        ("from 120 to 40 ms", "120 ms before, 40 ms after", []),
        ("no number", "", []),
        ("10 - 20%", "10 hosts, -20% drift", ["10", "20%"]),
        ("from -20% to 5%", "20% and 5%", ["-20%"]),
        ("minus 20%", "20%", ["20%"]),
        ("changed by - 20%", "20%", ["20%"]),
        ("changed by - 20%", "-20%", ["20%"]),
        ("10 -20%", "10, -20%", ["-20%"]),
        ("- 20% faster", "20%", []),
        ("\u0664\u0660\u066a", "40 files", ["\u0664\u0660\u066a"]),
        ("40 per cent", "40 files", ["40 per cent"]),
        ("%40", "40 files", ["%40"]),
        ("5\u2030", "5%", ["5\u2030"]),
        ("5 percentage points", "5%", ["5 percentage points"]),
        ("\u216b cases", "12 cases", ["\u216b"]),
        ("\u00bd of it", "1 of 2", ["\u00bd"]),
        ("10\u00b2", "102", ["10\u00b2"]),
        ("\u4e09\u5341", "30", ["\u4e09\u5341"]),
        ("\u56db\u5341%", "40%", ["\u56db\u5341"]),
        ("\u767e\u5206\u4e4b\u56db\u5341", "", ["\u767e\u5206\u4e4b\u56db\u5341"]),
        ("\u4e8c\u3007\u4e8c\u4e03", "", ["\u4e8c\u3007\u4e8c\u4e03"]),
    ],
)
def test_numbers_against_a_source(claim, source, missing):
    assert claims.missing_numbers(claim, [source]) == missing


@pytest.mark.parametrize(
    "text",
    ["一般", "万一", "十分", "千万", "一方", "三菱", "一点", "統一", "第一", "九州"]
    + ["五十嵐", "CO\u2082", "m\u00b2", "Phase\u2163"],
)
def test_ordinary_words_are_not_unclear_numbers(text):
    assert all(n.key for n in claims.numbers(text))
    assert claims.missing_numbers(text, [text]) == []


@pytest.mark.parametrize(
    ("text", "values"),
    [
        ("10%-20%", [(10, "%"), (20, "%")]),
        ("10%\u201320%", [(10, "%"), (20, "%")]),
        ("10%\u221220%", [(10, "%"), (20, "%")]),
        ("5\u2030-6\u2030", [(5, "\u2030"), (6, "\u2030")]),
        ("2 \u00d7-3 \u00d7", [(2, "x"), (3, "x")]),
        ("\u0661\u0660\u066a-\u0662\u0660\u066a", [(10, "%"), (20, "%")]),
        ("10\u201420%", [(10, "%"), (20, "%")]),
        ("Built in 2026 \u2014 40% faster", [(2026, ""), (40, "%")]),
        ("We tested 100 \u2014 50% passed", [(100, ""), (50, "%")]),
        ("We tested 100\n- 50% passed", [(100, ""), (50, "%")]),
        ("10% -20%", [(10, "%"), None]),
        ("-20%--5%", [(-20, "%"), None]),
        ("by \u201420%", [None]),
        ("fell -forty percent", [None]),
        ("from $50 to 100 last year", [(50, "usd"), (100, "usd")]),
        ("$50 to 100.", [(50, "usd"), (100, "usd")]),
        ("between \u20ac5 and 7 a day", [(5, "eur"), (7, "eur")]),
        ("$50-100 a month", [(50, "usd"), (100, "usd")]),
        ("$50 and 100 users", [(50, "usd"), (100, "")]),
        ("gave $50 to 100 users", [(50, "usd"), None]),
        ("$-50", [(-50, "usd")]),
        ("10-$ 20", [(10, "usd"), (20, "usd")]),
        ("a 5-day trip", [(5, "day")]),
        ("-$-50", [None]),
        ("forty\u034fms, 2 million\u034fms", [(40, "ms"), (2e6, "ms")]),
        ("tens of files", [None]),
        ("the ones that failed", []),
        ("-$ 50", [(-50, "usd")]),
        ("$ - 50", [None]),
        ("In 2026 $100 was saved", [(2026, ""), (100, "usd")]),
        ("40\u0301%", [(40, "%")]),
        ("40\n%", [(40, "")]),
        ("10-20k", [(10000, ""), (20000, "")]),
        ("$5-10 million", [(5e6, "usd"), (1e7, "usd")]),
        ("$5-$10 million", [(5e6, "usd"), (1e7, "usd")]),
        ("1\u20132 billion users", [(1e9, ""), (2e9, "")]),
        ("5-10 thousand ms", [(5000, "ms"), (10000, "ms")]),
        ("between 5 and 10 million", [(5e6, ""), (1e7, "")]),
        ("10k-20k", [(10000, ""), (20000, "")]),
        ("2026-10 million", [(2026, ""), (1e7, "")]),
        ("100 and 50% passed", [None, (50, "%")]),
        ("10, 20 and 30%", [None, None, (30, "%")]),
        ("between 10 and 20%", [(10, "%"), (20, "%")]),
        ("10% and 20%", [(10, "%"), (20, "%")]),
        ("3 runs and 9 seeds", [(3, ""), (9, "")]),
        ("In 2026, 50% passed", [(2026, ""), (50, "%")]),
        ("in 2026 100 users", [(2026, ""), (100, "")]),
        ("1 000", [None]),
        ("1 000 ms", [None]),
        ("10 20", [(10, ""), (20, "")]),
        ("In 2026 $ 50", [None, None]),
        ("In 2026 $50", [(2026, ""), (50, "usd")]),
        ("It costs 5 $. 50 files", [(5, "usd"), (50, "")]),
        ("It costs 5 $\n50 files", [(5, "usd"), (50, "")]),
    ],
)
def test_how_numbers_are_read(text, values):
    assert [n.key for n in claims.numbers(text)] == values


def test_no_invisible_character_hides_a_unit():
    ignorable = [
        c
        for c in map(chr, range(0x110000))
        if number_rules.INVISIBLE.match(c) or unicodedata.category(c) == "Zs"
    ]
    assert len(ignorable) > 4000
    for c in ignorable:
        assert [n.key for n in claims.numbers(f"40{c}%")] == [(40, "%")], hex(ord(c))


# Generated sentences. Every form is combined with every other one at random.

SPELLED = {
    "%": ["%", "\u066a", "\uff05", "\ufe6a", "percent", "per cent", "pct"],
    "pp": ["pp", "percentage points"],
    "\u2030": ["\u2030", "\u0609", "per mille"],
    "\u2031": ["\u2031", "bps", "basis points"],
    "x": ["x", "\u00d7", "times"],
    "ms": ["ms", "milliseconds"],
    "s": ["s", "seconds"],
    "min": ["min", "minutes"],
    "h": ["h", "hours"],
    "day": ["days"],
    "week": ["weeks"],
    "month": ["months"],
    "year": ["years"],
    "kb": ["KB"],
    "mb": ["MB"],
    "gb": ["GB"],
    "tb": ["TB"],
    "usd": ["$", "USD", "dollars"],
    "inr": ["\u20b9", "rupees"],
    "eur": ["\u20ac", "euros"],
    "": [""],
}
FRONT = {"$": "usd", "\u20b9": "inr", "\u20ac": "eur", "%": "%", "\u066a": "%"}
DIGITS = {
    "3": 3,
    "12": 12,
    "2.5": 2.5,
    "1,000": 1000,
    "12,50,000": 1250000,
    "\u0664\u0660": 40,
    "\uff19\uff19": 99,
    "7k": 7000,
    "2 million": 2e6,
}
WORDS = {"forty": 40, "twenty-five": 25, "two hundred and six": 206}
SPACE = [" ", "  ", "     ", "\u00a0", "\u202f", "\t", "\u034f", " \u200b ", "\u2063"]
TIGHT = ["-", "\u2010", "\u2011", "\u2012", "\u2013", "\u2212", "\u2014", "~"]
JOIN = [*TIGHT, *(f" {d} " for d in TIGHT if d != "\u2014"), "- ", " to ", " \u2192 "]
START = ["", "Latency changed by ", "We saw ", "It fell (", "Now "]
END = ["", ".", " in May.", ", then stopped", ")"]
MINUS = ["-", "\u2212", "\u2013", "minus ", "negative "]
# The forms that our own rule calls ambiguous, so they are always a mismatch.
AMBIGUOUS = [
    "{a} -{b}",  # a range or a negative number
    "{a} \u2212{b}",
    "{a}--{b}",  # a range, or a range to a negative number
    "changed by - {b}",  # a minus or a dash
    "= \u2013 {b}",
    "changed by \u2014{b}",
    "$ - 3",
    "$5 to 7 users",  # a price range, or money for 7 users
    "fell -forty percent",
    "five-ten percent",  # a range or a wrong number word
    "100 and {b} passed",  # does the unit belong to both?
    "10, 20 and {b}",
    "10, 20, and {b}",
    "10, 20, {b}",
    "ten or {b}",
    "grew from 5 to 10 million",  # from 5, or from 5 million?
    "5 \u2192 10 million",
    "$5 to 10 million users",
    "5, 10 and 20k users",
    "500-10k users",
    "1 000",  # one number or two
    "1\u00a0000 files",
    "$12 500.75",
    "1 000 000 ms",
    "In 2026 $ 50",  # the sign may belong to either
    "5 \u20ac 50",
    "\u216b",  # numerals without a certain value
    "\u56db\u5341%",
    "10\u00b2",
    "\u00bd",
    "dozens",
    "tens",
    "forty\u2063s",
    "2 millions",
]


def amount(rng, value, unit, minus=""):
    """One way to write the value with its unit."""
    spelled = rng.choice(SPELLED[unit])
    space = rng.choice(["", *SPACE])
    if spelled in FRONT and value in DIGITS and rng.random() < 0.5:
        if minus.strip() == minus and minus and spelled not in "%\u066a":
            return rng.choice([minus + spelled + value, spelled + minus + value])
        return minus + spelled + rng.choice(["", " ", "\u00a0"]) + value
    if spelled[:1].isascii() and spelled[:1].isalpha() and value == "7k":
        space = " "  # "7kms" is read as a name
    if spelled == "s" and value[-1].isalpha():
        space = " "  # "fortys" and "2 millions" are in AMBIGUOUS
    return minus + value + (space + spelled if spelled else "")


def generated(rng, unit, minus=""):
    """A sentence with one amount or a range, and the values that it states."""
    values = list(DIGITS) if minus[-1:] != " " and minus else [*DIGITS, *WORDS]
    first, second = rng.choice(values), rng.choice(list(DIGITS))
    start, end = rng.choice(START), rng.choice(END)
    if rng.random() < 0.5:
        return start + amount(rng, first, unit, minus) + end
    join = rng.choice(JOIN)
    if first in WORDS and join == "-":  # "forty-12" is a name
        join = " to "
    if second in ("7k", "2 million") and first not in ("1,000", "12,50,000", second):
        first = "1,000"  # "40-7k" has no clear size, see AMBIGUOUS
    left = first if minus == "" and rng.random() < 0.3 else None
    return (
        start
        + (left or amount(rng, first, unit, minus))
        + join
        + amount(rng, second, unit)
        + end
    )


def test_every_sentence_matches_itself():
    rng = random.Random(312)
    for _ in range(6000):
        unit, minus = rng.choice(list(SPELLED)), rng.choice(["", "", *MINUS])
        text = generated(rng, unit, minus)
        found = claims.numbers(text)
        assert found, ascii(text)
        assert claims.missing_numbers(text, [text]) == [], ascii(text)
        assert {n.key and n.key[1] for n in found} == {unit}, ascii(text)


@pytest.mark.parametrize("form", AMBIGUOUS, ids=ascii)
def test_ambiguous_forms_never_match(form):
    # None of these may be confirmed by a source with the same or another reading.
    rng = random.Random(312)
    for _ in range(50):
        a, b = (rng.choice(["3", "12", "2.5", "1,000"]) + "%" for _ in "ab")
        text = form.format(a=a, b=b)
        assert claims.missing_numbers(text, [text]), ascii(text)


def test_another_unit_or_sign_never_matches():
    rng = random.Random(313)
    for _ in range(6000):
        value = rng.choice([*DIGITS, *WORDS])
        one, other = rng.sample(list(SPELLED), 2)
        start, end = rng.choice(START), rng.choice(END)
        text = start + amount(rng, value, one) + end
        source = start + amount(rng, value, other) + end
        assert claims.missing_numbers(text, [source]), ascii((text, source))
        minus = rng.choice(MINUS if value in DIGITS else MINUS[3:])
        below = start + amount(rng, value, one, minus) + end
        assert claims.missing_numbers(text, [below]), ascii((text, below))
        assert claims.missing_numbers(below, [text]), ascii((below, text))


def test_sentence_positions_are_code_points():
    text = "\U0001f600 Hi there! We got 3.5 points, e.g. on set B.\nNext line"
    found = claims.sentences(text)
    assert [s.text for s in found] == [
        "\U0001f600 Hi there!",
        "We got 3.5 points, e.g. on set B.",
        "Next line",
    ]
    assert all(text[s.start : s.end] == s.text for s in found)


def states(result):
    return [(c.id, c.block_id, c.text, c.status) for c in result]


def test_same_sentence_keeps_its_state_wherever_it_moves():
    old = [Claim("a", "We ran 3 tests.", "confirmed", "1")]
    moved = claims.reconcile(old, [("a", "Hello."), ("b", "Oh. We ran 3 tests.")])
    assert states(moved) == [("1", "b", "We ran 3 tests.", "confirmed")]


@pytest.mark.parametrize("before", ["confirmed", "open"])
@pytest.mark.parametrize(
    "after", ["We ran 4 tests.", "We ran 3 tests!", "We ran  3 tests."]
)
def test_changed_sentence_is_stale(before, after):
    old = [Claim("a", "We ran 3 tests.", before, "1")]
    assert states(claims.reconcile(old, [("a", after)])) == [("1", "a", after, "stale")]


def test_sentence_without_a_statement_is_reworded_and_comes_back_stale():
    old = [Claim("a", "The parser handles 3 formats.", "confirmed", "1")]
    plain = claims.reconcile(old, [("a", "The parser handles formats.")])
    assert states(plain) == [("1", "a", "The parser handles 3 formats.", "reworded")]
    back = claims.reconcile(plain, [("a", "The parser handles 3 formats.")])
    assert states(back) == [("1", "a", "The parser handles 3 formats.", "stale")]


def test_removed_sentence_and_unrelated_new_one():
    old = [Claim("a", "We ran 3 tests.", "confirmed", "1")]
    new = claims.reconcile(old, [("a", "Coffee costs 90 rupees in Pune.")])
    assert states(new) == [(None, "a", "Coffee costs 90 rupees in Pune.", "open")]


def test_repeated_sentence_needs_two_confirmations():
    old = [Claim("a", "We ran 3 tests.", "confirmed", "1")]
    new = claims.reconcile(old, [("a", "We ran 3 tests. We ran 3 tests.")])
    assert [c.status for c in new] == ["confirmed", "open"]


def test_statement_listed_by_the_owner_survives_edits():
    old = [Claim("a", "The model rambles.", "confirmed", "1", by_owner=True)]
    same = claims.reconcile(old, [("a", "Hi. The model rambles.")])
    assert states(same) == [("1", "a", "The model rambles.", "confirmed")]
    changed = claims.reconcile(old, [("a", "The model rambles badly.")])
    assert states(changed) == [("1", "a", "The model rambles badly.", "stale")]
    assert changed[0].by_owner
    assert claims.reconcile(old, [("a", "Hi.")]) == []


def test_unlisted_sentences():
    text = "The model hallucinates on long prompts. We ran 3 tests. \U0001f600"
    found = claims.unlisted(text, {"We ran 3 tests."})
    assert [text[s.start : s.end] for s in found] == [
        "The model hallucinates on long prompts."
    ]


@pytest.mark.parametrize(
    "text",
    ["!" * 25000 + "a", "a-" * 12500, "a." * 12500, "1.\n" * 8000, "1," * 12500]
    + ["one" + " " * 24000 + "x", "![" * 12500, "just " * 5000, "'" * 25000]
    + ["\u5341" * 25000, "\u56db" * 25000, "\u56db\u5341" * 12500, "\u00bd" * 25000]
    + ["1,\u00bd" * 8000, "10 - " * 5000, "40" + "  " * 12000 + "%", "minus " * 4000]
    + ["10%-" * 6000, "$" * 25000, "$-" * 12500, "$5 to " * 4000, "40" + " " * 24000]
    + ["4\u0301" * 12500, "\u034f" * 25000, "\u2014 1" * 8000, "5 -" * 8000]
    + ["40" + "\u034f " * 12000 + "%"],
    ids=range(27),
)
def test_hostile_text_is_fast(text):
    begin = time.process_time()
    claims.reconcile([Claim("a", text[:3000], "confirmed", "1")], [("a", text)])
    counting.measure(text)
    flags.find("a", text, text[:1000], ["some word"], False)
    assert time.process_time() - begin < 2


# Flags


def kinds(text, alt=None, never=(), over=False):
    return [f.kind for f in flags.find("a", text, alt, list(never), over)]


KEY = "sk-" + "a1B2c3D4" * 4


def test_flags():
    assert kinds("plain words") == []
    assert kinds(f"key {KEY}") == ["secret"]
    assert kinds("x", alt=f"key {KEY}") == ["secret"]
    assert kinds("write to someone@example.invalid") == ["contact"]
    assert kinds("see /Users/someone/notes") == ["private_path"]
    assert kinds("a game-changer") == ["hype"]
    assert kinds("Follow me for more") == ["hype"]
    assert kinds("x", over=True) == ["over_limit"]
    assert kinds("x", alt="") == kinds("x", alt="  ") == ["missing_alt"]
    assert kinds("![](a.png)") == ["missing_alt"] and kinds("![A cat](a.png)") == []


def test_never_words_are_whole_words_in_any_case():
    assert kinds("We DELVE into it", never=["delve"]) == ["never_word"]
    assert kinds("delved", never=["delve"]) == []
    assert kinds("deep-dive", never=["deep dive"]) == ["never_word"]
    assert kinds("C++ is fine", never=["c++"]) == ["never_word"]
    assert kinds("anything", never=["...", ""]) == []


def test_flag_points_at_code_points_and_holds_no_text():
    text = f"\U0001f600 {KEY}"
    found = flags.find("a", text, None, [], False)[0]
    assert text[found.start : found.end] == KEY
    assert KEY not in repr(found) and found.blocking


# Writing


def test_fingerprint_covers_everything_that_is_approved():
    base = [Part("a"), Part("b")]
    other = [
        ("post", base),
        ("thread", [Part("b"), Part("a")]),
        ("thread", [Part("a\n\nb")]),
        ("thread", [Part("a"), Part("b", "")]),
        ("thread", [Part("a"), Part("b", "alt")]),
        ("thread", [Part("a"), Part("b ")]),
    ]
    shas = {writing.fingerprint(f, p) for f, p in other}
    assert len(shas) == len(other)
    assert writing.fingerprint("thread", base) not in shas
    assert writing.fingerprint("thread", list(base)) == writing.fingerprint(
        "thread", base
    )


def test_hooks_must_differ():
    a = Hook("The parser failed on long files", "observation")
    b = Hook("On long files the parser failed again", "result")
    c = Hook("What does a tokenizer hide?", "question")
    assert writing.distinct([a, b, c]) == [a, c]
    assert writing.distinct([a, a]) == [a]


def test_hook_replaces_the_earlier_one_only_where_it_still_stands():
    assert writing.put_hook("Body", "New", None) == "New\n\nBody"
    assert writing.put_hook("Old\n\nBody", "New", "Old") == "New\n\nBody"
    assert writing.put_hook("Older\n\nBody", "New", "Old") == "New\n\nOlder\n\nBody"
    assert writing.put_hook("New\n\nBody", "New", "New") == "New\n\nBody"
    assert writing.put_hook("", "New", None) == "New"


@pytest.mark.parametrize("format", ["post", "thread", "log", "linkedin"])
def test_built_in_draft_adds_no_number_and_drops_secrets(format):
    note = (
        f"# Title\n- We ran 3 tests. The key is {KEY}. Latency fell from 90 to 60 ms."
    )
    w = writing.compose(format, "Parser notes", note, "", 280)
    text = "\n".join([*w.blocks, *(h.text for h in w.hooks)])
    assert w.blocks and w.hooks and KEY not in text and "[removed]" not in text
    assert claims.missing_numbers(text, [note]) == []
    if format in writing.LIMITED:
        assert all(counting.measure(b)[0] <= 280 for b in w.blocks)


def test_built_in_edits_add_nothing():
    assert writing.revise("shorten", "It is really very fast.", "") == "It is fast."
    assert writing.revise("precise", "A revolutionary parser.", "") == "A parser."
    assert writing.revise("shorten", "Really", "") == "Really"
    note = writing.source_note("Log", None)
    assert writing.revise("evidence", "It works. ", note) == "It works. (Source: Log)"


def test_only_the_note_that_names_a_known_source_is_no_claim():
    note = writing.source_note("Run 3. We won 50%", "https://example.com/a")
    text = f"Calm words. {note}"
    assert claims.find_claims(text, [note]) == []
    assert claims.reconcile([], [("a", text)], [note]) == []
    for other in (
        text,  # no such source
        text.replace("50", "90"),
        "Calm words. (Source: we are 50% faster)",
        f"{note} We won 50%",
        f"We won 50% {note}",
    ):
        named = [] if other == text else [note]
        found = [c.text for c in claims.reconcile([], [("a", other)], named)]
        assert found and "%" in "".join(found), other
    # An older draft that listed it loses that statement, and only that one.
    old = claims.reconcile([], [("a", f"We won 9 times. {note}")])
    kept = claims.reconcile(old, [("a", f"We won 9 times. {note}")], [note])
    assert [c.text for c in kept if c.status != "reworded"] == ["We won 9 times."]


@pytest.mark.parametrize("format", ["post", "thread", "log", "linkedin"])
def test_built_in_draft_uses_shared_work_when_the_note_has_no_fact(format):
    shared = "# Release one\n- 40 files were parsed.\n- The reader is open."
    w = writing.compose(format, "Parser", "This surprised me.", shared, 280)
    text = "\n".join(w.blocks)
    assert "This surprised me." in text and "40 files were parsed." in text
    w = writing.compose(format, "Parser", "We ran 3 tests.", shared, 280)
    assert "40" not in "\n".join([*w.blocks, *(h.text for h in w.hooks)])
    assert "40 files" in writing.compose(format, "Parser", "", shared, 280).blocks[0]


def test_one_or_many():
    assert [metrics.many(n, "post") for n in (0, 1, 2)] == [
        "0 posts",
        "1 post",
        "2 posts",
    ]
    text = " ".join(metrics.notes([post("post", 0.1), post("post", None)]))
    assert "1 of 2 posts has no known rate and is in no median." in text
    assert "Small sample: 1 post with a known rate." in text


def test_half_a_secret_is_still_found_and_private_parts_come_back():
    text = f"a {KEY} b"
    assert writing.hidden(text, 4, 12, only="secret")[1] == [text[4:12]]
    text = "ask someone@example.invalid today"
    shown, parts = writing.hidden(text, 0, len(text))
    assert shown == "ask [removed] today"
    assert (
        writing.read_revision({"after": "Ask [removed]"}, parts)
        == "Ask someone@example.invalid"
    )
    for bad in ("Ask", "[removed] [removed]", "", 3):
        with pytest.raises(ValueError):
            writing.read_revision({"after": bad}, parts)


@pytest.mark.parametrize(
    "reply",
    [
        {"hooks": [], "blocks": []},
        {"hooks": [], "blocks": ["a", "b"]},
        {"hooks": [{"text": "a", "kind": "boast"}], "blocks": ["a"]},
        {"hooks": "a", "blocks": ["a"]},
        {"hooks": [], "blocks": [""]},
        {"hooks": [], "blocks": ["a\x00"]},
    ],
)
def test_bad_model_answers_are_refused(reply):
    with pytest.raises(ValueError):
        writing.read_written("post", reply)


def test_similar_titles():
    assert writing.similar(
        "Parser fails on long files", "The parser fails on long files!"
    )
    assert not writing.similar("Parser fails on long files", "Learning about attention")


# Links


@pytest.mark.parametrize(
    "platform,url,key",
    [
        ("x", "https://x.com/someone/status/123", "123"),
        ("x", "https://www.twitter.com/someone/status/0123?s=20", "123"),
        ("x", "https://mobile.x.com/i/web/status/123/photo/1", "123"),
        (
            "linkedin",
            "https://www.linkedin.com/feed/update/urn:li:activity:7000000000000000001/",
            "activity:7000000000000000001",
        ),
        (
            "linkedin",
            "https://www.linkedin.com/feed/update/urn%3Ali%3AugcPost%3A7000000000000000001",
            "ugcPost:7000000000000000001",
        ),
        (
            "linkedin",
            "https://in.linkedin.com/posts/someone_words-activity-7000000000000000001-AbCd",
            "activity:7000000000000000001",
        ),
        ("other", "https://Example.com/a/?utm_source=x&b=1#top", "example.com/a?b=1"),
    ],
)
def test_post_identity(platform, url, key):
    post = links.parse(platform, url)
    assert isinstance(post, links.Post) and post.key == key
    assert links.guess(url) == post


@pytest.mark.parametrize(
    "platform,url",
    [
        ("x", "https://x.com/someone"),
        ("x", "https://x.com.example.org/someone/status/123"),
        ("x", "https://example.org/x.com/a/status/123"),
        ("x", "javascript:alert(1)"),
        ("linkedin", "https://linkedin.com/in/someone"),
        ("linkedin", "https://notlinkedin.com/posts/a-activity-7000000000000000001-x"),
        ("other", "https://x.com/someone/status/123"),
        ("other", "https://user:pass@example.com/a"),
        ("other", "https://localhost/a"),
        ("other", "https://example.com:99999/"),
    ],
)
def test_other_addresses_are_refused(platform, url):
    assert isinstance(links.parse(platform, url), str)


# Metrics

TODAY = date(2027, 1, 20)
POSTS = [
    metrics.Published("p1", links.Post("x", "111", "111"), date(2027, 1, 5)),
    metrics.Published("p2", links.Post("x", "222", "222"), date(2027, 1, 6)),
]


def read(text):
    return metrics.parse_csv(text, POSTS, TODAY)


def test_csv_keeps_unknown_apart_from_zero():
    p = read(
        "\ufeffPost Link,Measured on,Impressions,Likes,Replies,Reposts\n"
        'https://x.com/a/status/111,2027-01-12,"1,200",0,,3\n'
    )
    row = p.rows[0]
    assert (row["impressions"], row["likes"], row["replies"]) == (1200, 0, None)
    assert row["clicks"] is None and row["measured_on"] == date(2027, 1, 12)
    assert any("clicks" in w for w in p.warnings)


@pytest.mark.parametrize("value", ["1.2K", "-3", "1.5", "about 9", "12%", "9" * 20])
def test_unclear_values_are_unknown_and_said(value):
    p = read(f"url;likes;replies\nhttps://x.com/a/status/111;{value};1\n")
    assert p.rows[0]["likes"] is None and p.rows[0]["replies"] == 1
    assert any("likes" in w for w in p.warnings)


def test_rows_that_cannot_be_used():
    p = read(
        "url,measured_on,likes\n"
        "https://x.com/a/status/999,2027-01-12,1\n"
        "https://x.com/a/status/111,03/04/2027,1\n"
        "https://x.com/a/status/111,2027-01-01,1\n"
        "https://x.com/a/status/111,2027-02-01,1\n"
        "https://x.com/a/status/111,2027-01-12,\n"
        "https://x.com/a/status/111,2027-01-12,1\n"
        "https://x.com/b/status/111,2027-01-12,2\n"
    )
    assert len(p.rows) == 1 and [u["line"] for u in p.unmatched] == [2, 3, 4, 5, 6, 8]


def test_a_post_date_is_not_a_measuring_date():
    p = read(
        "url,date,likes\nhttps://x.com/a/status/111,2027-01-05,1\nhttps://x.com/a/status/222,2027-01-15,1\n"
    )
    assert [r["measured_on"] for r in p.rows] == [TODAY, date(2027, 1, 15)]
    assert any("today" in w for w in p.warnings)


@pytest.mark.parametrize(
    "text",
    ["", "a,b\n1,2\n", "url\nx\n", "url,likes,likes\n", 'url,likes\n"' + "a" * 200_000],
)
def test_unreadable_files(text):
    with pytest.raises(ValueError):
        read(text)


SNAP = {"impressions": 200, "likes": 4, "replies": 1, "reposts": 0, "clicks": 5}


@pytest.mark.parametrize(
    "change,expected",
    [
        ({}, (0.05, 10, 200)),
        ({"clicks": None}, (None, None, 200)),
        ({"impressions": None}, (None, 10, None)),
        ({"impressions": 0}, (None, 10, 0)),
        (dict.fromkeys(metrics.ACTIONS, 0), (0.0, 0, 200)),
    ],
)
def test_engagement_needs_every_part(change, expected):
    e = metrics.engagement(SNAP | change)
    assert (e.value, e.numerator, e.denominator) == expected
    assert metrics.engagement(None) == metrics.Engagement(None, None, None)


def post(format, value, platform="x", day=5):
    return metrics.Measured(
        format, None, platform, date(2027, 1, day), date(2027, 1, 12), value
    )


def test_comparison_needs_five_known_rates_on_each_side():
    four = [post("post", 0.1)] * 5 + [post("thread", 0.2)] * 4
    unknown = [*four, post("thread", None)]
    groups = metrics.groups(unknown)
    assert [(g.name, g.n) for g in groups] == [("post", 5), ("thread", 4)]
    assert not metrics.comparison(groups)[0]
    allowed, reason = metrics.comparison(metrics.groups([*four, post("thread", 0.4)]))
    assert allowed and "not a cause" in reason


def test_notes_name_the_limits():
    assert metrics.notes([]) == ["There are no posts in this period."]
    text = " ".join(
        metrics.notes(
            [post("post", 0.1), post("post", None), post("post", 0.1, "linkedin", 9)]
        )
    )
    for part in (
        "1 of 3",
        "Small sample",
        "different dates",
        "different ages",
        "platforms",
        "not show why",
    ):
        assert part in text


# Voice


def test_samples_that_disagree_are_both_named():
    found = voice.conflicts(
        [
            voice.Sample("1", "Great day! \U0001f389"),
            voice.Sample("2", "We delve into it."),
        ],
        ["delve"],
    )
    by = {c.setting: c for c in found}
    assert {"emoji", "exclamation", "never_words"} <= by.keys()
    assert sorted(by["emoji"].sample_ids) == ["1", "2"]
    assert "voice profile decides" in by["emoji"].text
    assert voice.conflicts([voice.Sample("1", "Hello.")], []) == []
