"""RADAR's pure rules. All people, products and prices are synthetic. No database."""

import json
import time
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from pathlib import Path

import pytest

from atlas.agents.radar import matrix, origins, parse, people, rules
from atlas.agents.radar.matrix import Alternative, Feature, Page, Price, Snapshot
from atlas.agents.radar.origins import Record, digest, wording
from atlas.agents.radar.rules import Range

KEY = "k" * 40
DAY = date(2026, 12, 1)
NOW = datetime(2026, 12, 1, tzinfo=UTC)
CASES = json.loads((Path(__file__).parent / "estimate_cases.json").read_text())

# Estimates


@pytest.mark.parametrize("case", CASES, ids=lambda c: c["why"])
def test_estimates(case):
    given = [
        Range(**case[k]) for k in ("build_hours", "saved_per_week", "upkeep_per_week")
    ]
    e = rules.estimate(given[0], given[1], given[2], case["hours_ceiling"])
    assert {
        "net_per_week": {"low": e.net_low, "high": e.net_high},
        "break_even_weeks": {"low": e.weeks_low, "high": e.weeks_high},
        "verdict": e.verdict,
        "within_ceiling": e.within_ceiling,
    } == case["expected"]
    assert ("never" in e.text) == (e.verdict != "pays_back")


# People


def addr(url):
    found = people.address(KEY, url)
    assert found
    return found


def clean(text, names=()):
    return people.without_people(KEY, text, names)[0]


@pytest.mark.parametrize(
    ("text", "kept"),
    [
        ("Ask @anna_k about it", "Ask [removed] about it"),
        ("u/some-one said so", "[removed] said so"),
        ("Mail anna@example.org now", "Mail [removed] now"),
        ("Call +91 98765 43210 now", "Call [removed] now"),
        ("Call 98765 43210 now", "Call [removed] now"),
        ("Call (020) 2567-8901 now", "Call [removed] now"),
        ("My name is Anna Lee and I rewrite", "My name is [removed] and I rewrite"),
        ("I'm Anna from Pune", "I'm [removed] from Pune"),
        ("It is slow.\n\u2014 Anna Lee", "It is slow.\n\u2014 [removed]"),
        ("Great tool but slow - Jane Doe", "Great tool but slow - [removed]"),
        ("It is slow \u2013 Jane Q. Doe.", "It is slow \u2013 [removed]."),
        ("It is slow \u2014Jane Doe\nMore", "It is slow \u2014[removed]\nMore"),
        ("Thanks Ravi Kumar! It is too slow", "Thanks [removed]! It is too slow"),
        ("Hi Anna, it fails", "Hi [removed], it fails"),
        ("Dr. Rao was right", "Dr. [removed] was right"),
        ("See https://x.com/anna/status/12?s=20.", "See https://x.com/i/status/12."),
    ],
)
def test_people_are_taken_out(text, kept):
    assert clean(text) == kept
    assert clean(kept) == kept  # a second pass changes nothing


@pytest.mark.parametrize(
    "text",
    [
        "It costs 10 000 000 000 rupees",
        "Seen on 2026-12-31 at 10:30",
        "We made 1,000 rewrites in 20 days",
        "I'm German and it fails",
        "Version 1.2.3.4567 breaks",
        "- It does not save my work",
        "I went back to my old tool - Notion",
        "I went back to my old tool - Google Docs",
        "It is slow - Very Slow Indeed it is",
        "Thanks, it works",
    ],
)
def test_ordinary_text_stays(text):
    assert people.without_people(KEY, text) == (text, 0)


def test_compared_products_stay():
    text = "I use another one - Alpha Writes"
    assert clean(text).endswith("[removed]")
    assert people.without_people(KEY, text, (), ["alpha writes"]) == (text, 0)


def test_author_is_taken_out_of_the_text():
    assert (
        clean("Anna Lee here. ANNA LEE wants it", ["Anna Lee"])
        == "[removed] here. [removed] wants it"
    )
    a = people.reference(KEY, "@Anna")
    assert a == people.reference(KEY, " anna ") != people.reference("z" * 40, "anna")
    assert "anna" not in a


@pytest.mark.parametrize(
    ("a", "b"),
    [
        ("https://x.com/anna/status/12?s=20", "http://twitter.com/Bob/status/12/"),
        ("https://www.site.org/a/?utm_source=x&b=1", "https://site.org/a?b=1"),
        (
            "https://old.reddit.com/r/x/comments/ab1/title/",
            "https://reddit.com/r/x/comments/ab1",
        ),
        ("https://m.site.org:443/a#top", "https://site.org/a"),
        (
            "https://linkedin.com/posts/anna-lee_slow-activity-7123456789-ab",
            "https://www.linkedin.com/posts/x_y-activity-7123456789-cd",
        ),
    ],
)
def test_same_post(a, b):
    first, second = addr(a), addr(b)
    assert first == second and first[1]


@pytest.mark.parametrize(
    ("a", "b"),
    [
        ("https://site.org/a", "https://site.org/b"),
        ("https://site.org/a?id=1", "https://site.org/a?id=2"),
        ("https://site.org/a#c1", "https://site.org/a#c2"),
        ("https://medium.com/@anna/notes", "https://medium.com/@bob/notes"),
        ("https://site.org/A", "https://site.org/a"),
        (
            "https://reddit.com/r/x/comments/ab1/t/c1",
            "https://reddit.com/r/x/comments/ab1/t/c2",
        ),
    ],
)
def test_different_posts(a, b):
    assert addr(a)[1] != addr(b)[1]


@pytest.mark.parametrize(
    "url",
    [
        "https://site.org",
        "https://site.org/?utm_source=a",
        "https://x.com/anna",
        "https://reddit.com/user/anna",
        "https://linkedin.com/in/anna",
    ],
)
def test_home_pages_and_profiles_name_no_post(url):
    stored, post = addr(url)
    assert post is None and "anna" not in stored


def test_addresses_hide_people():
    for url in (
        "https://x.com/anna/status/1",
        "https://medium.com/@anna/a-b",
        "https://user:anna@site.org/a",
        "https://bsky.app/profile/anna.example/post/3k",
    ):
        stored, post = addr(url)
        assert "anna" not in stored and post
        assert addr(stored) == (stored, post)
    assert people.address(KEY, "https://[bad") is None
    assert people.address(KEY, "javascript:alert(1)") is None


# Origins


def rec(id, text="It is slow", author=None, url=None, origin=None):
    """As the service builds it."""
    found = addr(url) if url else None
    post = found[1] if found else None
    named = people.posts(KEY, text) + ([post] if post else [])
    return Record(id, digest(wording(text)), author, post, frozenset(named), origin)


U, V = "https://forum.example/t/1", "https://forum.example/t/2"


def test_three_copies_and_one_report_are_two_origins():
    found = origins.assign(
        [
            rec("1", "It loses my text", "anna", U),
            rec("2", f"RT: It loses my text! {U}", "bob", "https://x.com/bob/status/5"),
            rec("3", f"it loses my text {U}", "carl"),
            rec("4", "It loses my text", "dora", V),
        ]
    )
    assert len(found) == 4 and len(set(found.values())) == 2
    assert found["1"] == found["2"] == found["3"] != found["4"]


@pytest.mark.parametrize(
    ("a", "b"),
    [
        (rec("1", author="anna"), rec("2", author="bob")),
        (rec("1"), rec("2")),
        (rec("1", url=U), rec("2", url=V)),
        (rec("1", url="https://forum.example"), rec("2", url="https://forum.example/")),
        (rec("1", "It is slow", "anna", U), rec("2", "It is fast", "bob", U)),
        (rec("1", "Me too", "anna", U), rec("2", "Me too", "bob", U)),
        (rec("1", f"It is slow {U}"), rec("2", f"It is not slow {U}")),
        (rec("1", f"I need C {U}"), rec("2", f"I need C++ {U}")),
    ],
    ids=[
        "two people",
        "no source",
        "two posts",
        "home page",
        "two comments",
        "me too",
        "opposite",
        "signs",
    ],
)
def test_wording_never_joins_people(a, b):
    assert len(set(origins.assign([a, b]).values())) == 2
    assert len(set(origins.assign([b, a]).values())) == 2


def test_a_record_never_joins_two_people():
    unknown = rec("3", "It is red", None, U)
    found = origins.assign(
        [rec("1", "It is slow", "anna", U), rec("2", "It is fast", "bob", U), unknown]
    )
    assert found == {"1": "1", "2": "2", "3": "1"}


def test_stored_origins_never_move():
    stored = [
        rec("1", url=U, origin="x"),
        rec("2", url=U, origin="y"),
    ]  # split by the owner
    assert origins.assign([rec("3", url=U)], stored) == {"3": "x"}


# Import


def test_csv():
    text = (
        "text;source;url;date;kind;author;private\n"
        '"It fails; I asked Anna Lee";forum;https://x.com/b/status/1;2026-11-02;complaint;Bob Ray;\n'
        "Works for me;;;;usage;Anna Lee;no\n"
        ";forum;;;;;\n"
        "Bad date;forum;;02/11/2026;;;\n"
        "Bad kind;forum;;;praise;;\n"
        "Bad url;forum;ftp://x;;;;\n"
        "Write to anna@example.org;forum;bad;;;;\n"
    )
    p = parse.parse_csv(KEY, text)
    assert [i["line"] for i in p.items] == [2, 3]
    one, two = p.items
    assert one["text"] == "It fails; I asked [removed]" and one["posted_on"] == date(
        2026, 11, 2
    )
    assert (one["kind"], one["private"], one["url"]) == (
        "complaint",
        False,
        "https://x.com/i/status/1",
    )
    assert (two["source"], two["private"], two["posted_on"]) == ("pasted", False, None)
    assert two["author_ref"] == people.reference(KEY, "Anna Lee")
    assert [x["line"] for x in p.problems] == [4, 5, 6, 7, 8]
    assert "anna" not in str([p.items, p.problems]).lower()


@pytest.mark.parametrize(
    "text", ["", "a,b\n1,2", 'text\n"open', "\x00", "text\n" + "a" * 200_000]
)
def test_broken_csv_gives_reasons(text):
    p = parse.parse_csv(KEY, text)
    assert p.problems and not p.items


def test_pasted_text():
    p = parse.parse_text(KEY, f"It is slow\nand it fails {U}\n\n\nGood for me")
    assert [(i["line"], i["text"], i["url"]) for i in p.items] == [
        (1, "It is slow\nand it fails", U),
        (5, "Good for me", None),
    ]
    assert [i["private"] for i in p.items] == [False, True]
    assert len(parse.parse_text(KEY, "one\ntwo\nthree").items) == 3
    assert parse.parse_text(KEY, " \n ").items == []
    assert parse.parse_text(KEY, U).items[0]["text"] == U


# Matrix


def snap(
    id="s1",
    alt="a",
    days=0,
    plan="Pro",
    region="IN",
    user="single",
    price=None,
    ok=True,
    at=0,
):
    return Snapshot(
        id,
        alt,
        DAY - timedelta(days=days),
        NOW + timedelta(seconds=at),
        plan,
        region,
        user,
        ok,
        None if ok else "timeout",
        price,
    )


A, B = Alternative("a", "Alpha", "direct", 2), Alternative("b", "Beta", "direct", 3)
HAND, NOTHING = (
    Alternative("m", "By hand", "manual", 0),
    Alternative("n", "Nothing", "nothing", 1),
)


def build(alternatives, snapshots, features=(), **more):
    return matrix.build(
        list(alternatives), list(snapshots), list(features), DAY, **more
    )


def test_silence_and_failed_checks_are_unknown():
    m = build(
        [HAND, NOTHING, A, B],
        [snap(), snap("s2", "b", ok=False)],
        [Feature("s1", "Export", "observed", "CSV")],
    )
    assert [c["alternative_id"] for c in m["columns"]] == ["m", "n", "a", "b"]
    assert [c["state"] for c in m["rows"][0]["cells"]] == [
        "unknown",
        "unknown",
        "observed",
        "unknown",
    ]
    assert m["columns"][0]["last_check"] is None
    failed = m["columns"][3]
    assert failed["snapshot"] is None and failed["last_check"]["check"] == "failed"
    assert m["rows"][0]["why_not"] == ["Not known for Beta"]


def test_a_failed_check_does_not_replace_the_last_good_one():
    m = build(
        [A], [snap(days=5), snap("s2", ok=False)], [Feature("s1", "Export", "observed")]
    )
    assert m["columns"][0]["snapshot"]["id"] == "s1"
    assert m["columns"][0]["last_check"]["check"] == "failed"
    assert m["rows"][0]["cells"][0]["state"] == "observed"


def test_contradiction_only_on_the_same_day():
    yes, no = (
        Feature("s1", "Export", "observed", "yes"),
        Feature("s2", "export ", "unavailable", "no"),
    )
    same_day = build([A], [snap(), snap("s2", at=1)], [yes, no])["rows"]
    assert len(same_day) == 1
    c = same_day[0]["cells"][0]
    assert (c["state"], c["conflict"], len(c["sources"])) == ("contradicted", True, 2)
    newer = build([A], [snap(days=1), snap("s2")], [yes, no])["rows"][0]["cells"][0]
    assert (newer["state"], newer["conflict"], len(newer["sources"])) == (
        "unavailable",
        False,
        1,
    )
    # The newer page says nothing about it, so nothing is known now.
    assert (
        build([A], [snap(days=1), snap("s2")], [yes])["rows"][0]["cells"][0]["state"]
        == "unknown"
    )


def test_different_figures_on_one_day_contradict():
    f = [
        Feature("s1", "Limit", "observed", "5 files"),
        Feature("s2", "Limit", "observed", "10 files"),
    ]
    assert build([A], [snap(), snap("s2")], f)["rows"][0]["cells"][0]["conflict"]
    assert not matrix.disagree(
        f[0], Feature("x", "Limit", "vendor_claimed", "five files")
    )


@pytest.mark.parametrize(
    ("scope", "reached"),
    [
        ({"plan": "", "region": "", "user": ""}, ["Free", "Pro"]),
        ({"plan": " PRO ", "region": ""}, ["Pro"]),
        ({"plan": "", "region": "Mars"}, []),
        ({"plan": "Team"}, []),
    ],
)
def test_failed_check_makes_no_second_column(scope, reached):
    pages = [snap(), snap("s2", plan="Free")]
    failed = snap("s3", ok=False, at=9, **scope)
    before = build([A], pages, [])["columns"]
    after = build([A], [*pages, failed], [])["columns"]
    assert [c["key"] for c in after] == [c["key"] for c in before]
    assert [c["snapshot"] for c in after] == [c["snapshot"] for c in before]
    hit = [
        c["snapshot"]["plan"]
        for c in after
        if c["last_check"] and c["last_check"]["check"] == "failed"
    ]
    assert hit == reached


def test_only_failed_checks_make_one_empty_column():
    failed = [
        snap("s1", days=1, ok=False, plan="Free"),
        snap("s2", ok=False, plan="Pro"),
    ]
    (c,) = build([A], failed, [])["columns"]
    assert c["snapshot"] is None and c["last_check"]["check"] == "failed"
    assert c["last_check"]["observed_on"] == DAY


def test_plans_are_not_merged():
    f = [Feature("s1", "Export", "observed"), Feature("s2", "Export", "unavailable")]
    m = build([A], [snap(), snap("s2", plan="Free")], f)
    assert len(m["columns"]) == 2 and len({c["key"] for c in m["columns"]}) == 2
    assert not any(c["conflict"] for c in m["rows"][0]["cells"])
    assert m["rows"][0]["why_not"] == ["Plan differs: Free, Pro"]
    assert len(build([A], [snap(), snap("s2", plan=" PRO ")], f)["columns"]) == 1


@pytest.mark.parametrize(
    ("other", "why"),
    [
        ({}, []),
        ({"plan": None}, ["Plan is not known everywhere"]),
        ({"region": "US"}, ["Region differs: IN, US"]),
        ({"user": "team"}, ["User type differs: single, team"]),
        ({"days": 30}, []),
        ({"days": 31}, ["Checked more than 30 days apart"]),
    ],
)
def test_comparable(other, why):
    f = [
        Feature("s1", "Export", "observed", "CSV"),
        Feature("s2", "Export", "observed", "csv"),
    ]
    r = build([NOTHING, A, B], [snap(), snap("s2", "b", **other)], f)["rows"][0]
    assert (r["comparable"], r["why_not"]) == (not why, why)


def test_only_differences():
    f = [
        Feature("s1", "Same", "observed", "CSV"),
        Feature("s2", "Same", "observed", "csv"),
        Feature("s1", "Other", "observed", "CSV"),
        Feature("s2", "Other", "unavailable", "none"),
        Feature("s1", "Half", "observed"),
    ]
    given = [NOTHING, A, B], [snap(), snap("s2", "b")], f
    assert build(*given)["hidden"] == 0
    m = build(*given, only_differences=True)
    assert m["hidden"] == 1 and [r["task"] for r in m["rows"]] == ["Other", "Half"]


def test_stale_after_90_days():
    for days, old in ((90, False), (91, True)):
        assert build([A], [snap(days=days)])["columns"][0]["snapshot"]["stale"] is old


# Prices


def money(amount, period="month", currency="USD", per="user"):
    return Price(Decimal(amount), currency, period, per)


def test_price_period():
    p = build([A], [snap(price=money("100", "year"))])["prices"][0]
    assert p["per_month"] == 8.33
    assert (
        p["shown"]
        == "USD 100 a year for each user, that is 8.33 a month when paid yearly"
    )
    assert (
        build([A], [snap(price=money("100", "once"))])["prices"][0]["per_month"] is None
    )
    assert build([A], [snap(price=money("0", "free"))])["prices"][0]["per_month"] == 0


@pytest.mark.parametrize(
    ("a", "b", "why"),
    [
        (money("10"), money("120", "year"), []),
        (money("10"), money("10", currency="INR"), ["Currency differs: INR, USD"]),
        (money("10"), money("10", per="team"), ["Priced for each team and each user"]),
        (money("10"), money("10", per=None), ["It is not known for whom the price is"]),
        (money("10"), money("99", "once"), ["Paid once, not monthly"]),
        (money("10"), money("0", "free", "INR", None), []),
        (money("0", "free"), money("99", "once"), ["Paid once, not monthly"]),
    ],
)
def test_comparable_prices(a, b, why):
    found = build([A, B], [snap(price=a), snap("s2", "b", price=b)])["prices"]
    assert [p["why_not"] for p in found] == [why, why]


def test_prices_of_other_plans_and_double_prices():
    found = build(
        [A, B],
        [snap(price=money("10")), snap("s2", "b", plan="Team", price=money("10"))],
    )["prices"]
    assert found[0]["why_not"] == ["Plan differs: Pro, Team"]
    two = build([A], [snap(price=money("10")), snap("s2", price=money("12"))])[
        "prices"
    ][0]
    assert two["per_month"] is None and not two["comparable"]
    assert two["shown"] == "USD 10 a month for each user / USD 12 a month for each user"


# Changes


@pytest.mark.parametrize(
    ("before", "after", "kind"),
    [
        ("Export to CSV.", "export  to CSV!", "cosmetic"),
        ("It\u2019s \u201cfast\u201d", 'It\'s "fast"', "cosmetic"),
        ("1,000 files", "1000 files", "cosmetic"),
        ("Costs $1.0", "Costs $10", "text"),
        ("Up to 5 files", "Up to 50 files", "text"),
        ("10-20 files", "1020 files", "text"),
        ("You can export", "You can't export", "text"),
        ("Needs C", "Needs C++", "text"),
        ("5% off", "5 off", "text"),
        ("from -5 to 5", "from 5 to 5", "text"),
        ("< 10 files", "> 10 files", "text"),
        ("A is new. B is new.", "B is new. A is new.", "text"),
        ("Same", "Same", None),
    ],
)
def test_cosmetic_or_not(before, after, kind):
    found = matrix.text_change(before, after)
    assert (found[0] if found else None) == kind


def test_changes():
    def page(text, price, *features):
        return Page(text, price, features)

    a = page(
        "Old. Same.",
        money("10"),
        Feature("1", "Export", "unavailable", "none"),
        Feature("1", "Sync", "unknown"),
    )
    b = page(
        "New. Same.",
        money("120", "year"),
        Feature("2", "export", "observed", "CSV"),
        Feature("2", "Sync", "observed"),
    )
    found = matrix.changes(a, b)
    assert [c.kind for c in found] == ["price", "feature", "text"]
    assert (found[1].before, found[1].after, found[1].task) == (
        "unavailable: none",
        "observed: CSV",
        "export",
    )
    assert (found[2].before, found[2].after) == ("Old.", "New.")
    assert matrix.changes(a, a) == []
    # A price that was not recorded is unknown. It did not go away.
    assert [c.kind for c in matrix.changes(a, page("Old. Same.", None))] == []


# What a memo may say


@pytest.mark.parametrize(
    "text",
    [
        "The market size is $5B.",
        "This is a $2 billion market.",
        "It could be a $5B market.",
        "40% of users want this.",
        "Forty percent of developers need it.",
        "Most developers want a local tool.",
        "Everyone needs this.",
        "People are willing to pay.",
        "Users would happily pay for it.",
        "They'll buy it.",
        "There is strong demand.",
        "We do not know the price, but people will pay.",
        "If we build it, users will pay.",
        "No doubt people would pay.",
        "Not only would users pay, they ask for it.",
        "Three records came in. Demand is clear.",
        "We could capture 1% of the market.",
        "We may reach 5 percent of the market.",
        "Nobody doubts that people would pay.",
        "It can't be denied that most users want it.",
        "I never doubted that users will pay.",
        "People\u2019ll pay and nobody\u2019s asking why, so most users want it.",
    ],
)
def test_unsupported_demand(text):
    assert rules.unsupported_demand(text)


@pytest.mark.parametrize(
    "text",
    [
        "We do not know if anyone would pay.",
        "Nobody said that they would pay.",
        "The market size is unknown.",
        "Would people pay?",
        "It is unclear whether most users want this.",
        "People might pay.",
        "The counts do not show that 40% of users want this.",
        "There is no evidence of strong demand.",
        "We have no data and doubt that people would pay.",
        "Nobody asked the question whether people would pay.",
        "4 records from 2 origins describe the same loss.",
        "I would pay for an offline tool.",
        "Three people paid for the pilot.",
        "Export takes 40% of my time.",
        "The marketing page is old.",
    ],
)
def test_denial_doubt_and_plain_facts_pass(text):
    assert rules.unsupported_demand(text) == []


def test_the_sentence_is_named():
    assert rules.unsupported_demand("It is small. Users will pay! Good.") == [
        "Users will pay!"
    ]


@pytest.mark.parametrize(
    "quote",
    [
        "Export is not available",
        "No export",
        "can\u2019t export",
        "only on Team",
        "without sync",
    ],
)
def test_words_for_absence(quote):
    assert rules.states_absence(quote)


@pytest.mark.parametrize(
    "quote",
    [
        "Export to CSV",
        "Notes and nothings",
        "Our roadmap",
        "",
        "No other tool works offline",
        "Not only offline but also synced",
        "Nothing else exports this",
        "Export without limits",
        "You don\u2019t need a plan",
        "Never lose a note",
    ],
)
def test_silence_is_not_absence(quote):
    assert not rules.states_absence(quote)


HOSTILE = [
    "@a" * 12500, "u/" * 12500, "1" * 25000, "12 " * 8000, "(12" * 8000, "I'm A " * 4000, "A " * 12500, "Name: A" * 3500,
    "https://a.b/" * 2000, "https://" * 3000, "a.b@" * 6000, " " * 25000, "\n" * 25000, "- A\n" * 6000, "market " * 3500,
    "$1 " * 8000, "most the our " * 2000, "would a b " * 2500, "x.!" * 8000, "a, " * 8000, "not only " * 2500, "\u2014" * 25000,
    " - Ab" * 4000, "Hi A " * 5000, "no a " * 5000, "- Aa Bb " * 3000,
]  # fmt: skip


@pytest.mark.parametrize("text", HOSTILE, ids=range(len(HOSTILE)))
def test_hostile_text_is_fast(text):
    begin = time.process_time()
    people.without_people(KEY, text)
    people.posts(KEY, text)
    parse.parse_text(KEY, text)
    parse.parse_csv(KEY, "text\n" + text)
    rules.unsupported_demand(text)
    rules.states_absence(text)
    matrix.text_change(text, text + " b")
    wording(text)
    assert time.process_time() - begin < 2


def test_many_records_are_fast():
    begin = time.process_time()
    found = origins.assign([rec(str(i), f"Text {i}", f"p{i}", U) for i in range(1500)])
    assert len(set(found.values())) == 1500
    rows = "".join(
        f"I met Name{i} Last{i} today,Name{i} Last{i}\n" for i in range(2000)
    )
    p = parse.parse_csv(KEY, "text,author\n" + rows)
    assert len(p.items) == 2000 and "Last" not in str([i["text"] for i in p.items])
    assert time.process_time() - begin < 5


# Found in the review of T-402


@pytest.mark.parametrize(
    "text",
    [
        "I use:\n- Obsidian\n- Google Docs\n- Notion",
        "Instead of this I use:\n- Obsidian",
        "Hi Obsidian team, love it",
        "Hello Google Docs team, it is slow",
    ],
)
def test_products_in_lists_and_greetings_stay(text):
    assert people.without_people("k", text) == (text, 0)


@pytest.mark.parametrize(
    "text",
    [
        "Too slow.\n- Priya",
        "Too slow.\n- Priya S.",
        "Too slow.\n\u2014 Priya\nPS: fix it",
    ],
)
def test_a_signature_on_its_own_line_goes(text):
    clean, n = people.without_people("k", text)
    assert "Priya" not in clean and n == 1


def test_a_question_states_no_absence():
    assert not rules.states_absence("No internet? No problem.")
    assert rules.states_absence("Offline? Not available.")


# Found by AGY in T-407


@pytest.mark.parametrize(
    "text",
    [
        "SSO support is not stated on this page.",
        "Limits are not mentioned here",
        "No information about offline mode",
        "It doesn't say whether it works offline",
        "There is no API documentation",
    ],
)
def test_silence_is_no_absence(text):
    assert not rules.states_absence(text)
    assert rules.states_absence(text + " Export is not available.")


@pytest.mark.parametrize(
    ("text", "found"),
    [
        ("There is no competitor and the TAM is $5B.", True),
        ("Users have no alternative and will pay $50/month.", True),
        ("Customers are ready to spend $50/month on this.", True),
        ("It is not tested and people will pay for it", True),
        ("Users will spend less time on this", False),
        ("There is no evidence that users want it and would pay.", False),
        ("We do not know if people want this and would pay", False),
        ("There is no demand and no market", False),
    ],
)
def test_an_unrelated_no_does_not_excuse_a_demand_claim(text, found):
    assert bool(rules.unsupported_demand(text)) is found


@pytest.mark.parametrize(
    ("text", "gone"),
    [
        ("1-800-555-0199", True),
        ("+1.555.867.5309", True),
        ("Phone:555-867-5309", True),
        ("10.0.0.1 and v1.2.3.4", False),
        ("1 000 000 000 users", False),
        ("2026-12-31 10:20", False),
    ],
)
def test_more_phone_numbers(text, gone):
    clean, n = people.without_people("k", text)
    assert (clean != text, n) == (gone, int(gone))


def test_a_problem_is_masked_before_it_is_cut():
    text = "x" * 190 + " secretperson@example.org Morgan Vance"
    found = parse.parse_csv(
        "k",
        f'text,author,date\n"{text}",Morgan Vance,never\n"Morgan Vance said so",,never\n',
    )
    assert len(found.problems) == 2
    assert not any(
        "secret" in p["text"] or "Morgan" in p["text"] for p in found.problems
    )


def test_one_old_record_is_old():
    item = {"source": "A", "counterexample": True, "stale": True}
    assert "1 is older than a year." in rules.feedback_notes([item], 1, True)
    two = [item, item | {"stale": None}]
    assert "1 has no date." in rules.feedback_notes(two, 2, True)
    assert "2 are older than a year." in rules.feedback_notes([item] * 2, 2, True)
