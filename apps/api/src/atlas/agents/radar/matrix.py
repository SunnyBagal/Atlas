"""The comparison of alternatives. Pure functions.

A cell says what one page said on one day. Silence, a failed check and a missing
page are all `unknown`, and nothing is compared across plans or currencies.
"""

import hashlib
import re
import unicodedata
from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import Decimal
from itertools import combinations
from typing import Any, Literal

from atlas.core.numbers import numbers

from .rules import STALE_SNAPSHOT, too_old

MOST_DAYS = 30
FIRST = {"manual": 0, "nothing": 1}
SAYS_YES = {"observed", "vendor_claimed"}
State = Literal["observed", "vendor_claimed", "contradicted", "unavailable", "unknown"]


def same(text: str | None) -> str:
    """One way to write a name: spaces joined, case ignored."""
    return " ".join(unicodedata.normalize("NFKC", text or "").split()).casefold()


@dataclass(frozen=True)
class Price:
    amount: Decimal
    currency: str
    period: Literal["month", "year", "once", "free"]
    per: str | None = None


@dataclass(frozen=True)
class Alternative:
    id: str
    name: str
    kind: str
    position: int = 0


@dataclass(frozen=True)
class Snapshot:
    id: str
    alternative_id: str
    observed_on: date
    created_at: datetime
    plan: str | None = None
    region: str | None = None
    user_type: str | None = None
    ok: bool = True
    failure: str | None = None
    price: Price | None = None

    @property
    def scope(self) -> tuple[str, str, str]:
        return same(self.plan), same(self.region), same(self.user_type)

    @property
    def age(self) -> tuple[date, datetime, str]:
        return self.observed_on, self.created_at, self.id


@dataclass(frozen=True)
class Feature:
    snapshot_id: str
    task: str
    state: State
    text: str = ""
    quote: dict[str, Any] | None = None


@dataclass
class Column:
    key: str
    alternative: Alternative
    shown: list[Snapshot] = field(default_factory=list)  # newest day, newest first
    last: Snapshot | None = None

    @property
    def snapshot(self) -> Snapshot | None:
        return self.shown[0] if self.shown else None

    @property
    def empty(self) -> bool:
        """Doing nothing, or by hand, without a page: there is nothing to look up."""
        return self.alternative.kind in FIRST and self.last is None


def _may_cover(check: tuple, scope: tuple) -> bool:
    """An empty plan, region or user type contradicts nothing."""
    return all(not a or not b or a == b for a, b in zip(check, scope, strict=True))


def columns(alternatives: list[Alternative], snapshots: list[Snapshot]) -> list[Column]:
    """One column for every alternative, plan, region and user type with a good page.

    A failed check makes no column of its own. It is the last check of every column
    it may be about. Without any good page an alternative has one empty column.
    """
    of: dict[str, list[Snapshot]] = {}
    for s in sorted(snapshots, key=lambda s: s.age, reverse=True):
        of.setdefault(s.alternative_id, []).append(s)
    result = []
    for a in sorted(
        alternatives, key=lambda a: (FIRST.get(a.kind, 2), a.position, a.id)
    ):
        found = of.get(a.id, [])
        for scope in sorted({s.scope for s in found if s.ok}) or [("", "", "")]:
            good = [s for s in found if s.ok and s.scope == scope]
            checks = [
                s
                for s in found
                if (s.scope == scope if s.ok else _may_cover(s.scope, scope))
            ]
            key = hashlib.sha256("\x1f".join([a.id, *scope]).encode()).hexdigest()[:16]
            newest = [s for s in good if s.observed_on == good[0].observed_on]
            result.append(Column(key, a, newest, checks[0] if checks else None))
    return result


def _figures(text: str) -> set:
    return {n.key for n in numbers(text)}


def disagree(a: Feature, b: Feature) -> bool:
    """One says yes and the other no, or both name different figures."""
    if (a.state in SAYS_YES) != (b.state in SAYS_YES):
        return True
    x, y = _figures(a.text), _figures(b.text)
    return bool(x and y and x != y)


def cell(column: Column, features: list[Feature]) -> dict[str, Any]:
    """`features` are the observations of this task in the snapshots of the column."""
    days = {s.id: s for s in column.shown}
    known = sorted(
        (f for f in features if f.snapshot_id in days and f.state != "unknown"),
        key=lambda f: days[f.snapshot_id].age,
        reverse=True,
    )
    if not known:
        empty = {"state": "unknown", "text": "", "snapshot_id": None, "quote": None}
        return empty | {"conflict": False, "sources": []}
    conflict = any(f.state == "contradicted" for f in known) or any(
        disagree(a, b) for a, b in combinations(known[:20], 2)
    )
    # A page that was seen working is stronger than a promise of the vendor.
    main = next((f for f in known if f.state == "observed"), known[0])
    text = main.text
    if conflict:
        main, text = (
            known[0],
            " / ".join(dict.fromkeys(f.text for f in known if f.text)),
        )
    return {
        "state": "contradicted" if conflict else main.state,
        "text": text,
        "snapshot_id": main.snapshot_id,
        "quote": main.quote,
        "conflict": conflict,
        "sources": [
            {
                "snapshot_id": f.snapshot_id,
                "observed_on": days[f.snapshot_id].observed_on,
                "state": f.state,
                "text": f.text,
                "quote": f.quote,
            }
            for f in known
        ],
    }


def differences(shown: list[Column]) -> list[str]:
    """Why these columns cannot be compared side by side. Empty when they can."""
    found = []
    pages = [(c, c.snapshot) for c in shown if c.snapshot]
    for name, label in (
        ("plan", "Plan"),
        ("region", "Region"),
        ("user_type", "User type"),
    ):
        # A plan means nothing for work that is done by hand.
        values = [
            getattr(s, name)
            for c, s in pages
            if name != "plan" or c.alternative.kind not in FIRST
        ]
        if any(v is None for v in values):
            found.append(f"{label} is not known everywhere")
        known = dict.fromkeys(v for v in values if v is not None)
        if len({same(v) for v in known}) > 1:
            found.append(f"{label} differs: {', '.join(sorted(known))}"[:300])
    dates = [s.observed_on for _, s in pages]
    if dates and (max(dates) - min(dates)).days > MOST_DAYS:
        found.append(f"Checked more than {MOST_DAYS} days apart")
    return found


def row(task: str, shown: list[Column], features: list[Feature]) -> dict[str, Any]:
    cells = [cell(c, features) for c in shown]
    used = [(c, x) for c, x in zip(shown, cells, strict=True) if not c.empty]
    unknown = [c.alternative.name for c, x in used if x["state"] == "unknown"]
    why = differences([c for c, _ in used])
    if unknown:
        why.insert(0, f"Not known for {', '.join(dict.fromkeys(unknown))}"[:300])
    if any(x["conflict"] for _, x in used):
        why.append("Sources contradict each other")
    if len(used) < 2:
        why.append("There is nothing to compare with")
    return {"task": task, "cells": cells, "comparable": not why, "why_not": why}


def identical(r: dict[str, Any], shown: list[Column]) -> bool:
    """Every column says the same. Something unknown is never the same."""
    used = [x for c, x in zip(shown, r["cells"], strict=True) if not c.empty]
    if len(used) < 2 or any(x["state"] == "unknown" or x["conflict"] for x in used):
        return False
    return len({(x["state"], same(x["text"])) for x in used}) == 1


# Prices


def per_month(p: Price) -> Decimal | None:
    if p.period == "once":
        return None
    return p.amount / 12 if p.period == "year" else p.amount


def _plain(x: Decimal) -> str:
    text = f"{x:f}"
    return text.rstrip("0").rstrip(".") if "." in text else text


def shown_price(p: Price) -> str:
    if p.period == "free":
        return "Free"
    who = f" for each {p.per}" if p.per else ""
    amount = f"{p.currency} {_plain(p.amount)}"
    if p.period == "once":
        return f"{amount} once{who}"
    if p.period == "month":
        return f"{amount} a month{who}"
    return f"{amount} a year{who}, that is {p.amount / 12:.2f} a month when paid yearly"


def price_gaps(a: Price, b: Price) -> list[str]:
    """Free is free in every currency. Anything else needs equal terms."""
    found = []
    if "free" in (a.period, b.period):
        other = b if a.period == "free" else a
        return ["Paid once, not monthly"] if other.period == "once" else []
    if a.currency != b.currency:
        found.append(f"Currency differs: {', '.join(sorted({a.currency, b.currency}))}")
    if "once" in (a.period, b.period) and a.period != b.period:
        found.append("Paid once, not monthly")
    if a.per is None or b.per is None:
        if a.per != b.per or a.per is None:
            found.append("It is not known for whom the price is")
    elif a.per != b.per:
        found.append(f"Priced for each {' and each '.join(sorted({a.per, b.per}))}")
    return found


def prices(shown: list[Column]) -> list[dict[str, Any]]:
    priced = [
        (c, s.price)
        for c in shown
        if (s := next((s for s in c.shown if s.price), None))
    ]
    result = []
    for c, p in priced:
        assert p
        own = {s.price for s in c.shown if s.price}
        why = [] if len(own) == 1 else ["Two prices were recorded on the same day"]
        others = [(o, q) for o, q in priced if o is not c]
        for o, q in others:
            assert q
            why += price_gaps(p, q) + differences([c, o])
        if not others:
            why.append("There is no other price")
        month = per_month(p) if len(own) == 1 else None
        result.append(
            {
                "alternative_id": c.alternative.id,
                "column_key": c.key,
                "per_month": None if month is None else float(round(month, 2)),
                "shown": " / ".join(sorted(shown_price(x) for x in own)),
                "comparable": not why,
                "why_not": list(dict.fromkeys(why)),
            }
        )
    return result


def build(
    alternatives: list[Alternative],
    snapshots: list[Snapshot],
    features: list[Feature],
    today: date,
    only_differences: bool = False,
) -> dict[str, Any]:
    shown = columns(alternatives, snapshots)
    tasks: dict[str, tuple[str, list[Feature]]] = {}
    for f in features:
        tasks.setdefault(same(f.task), (f.task, []))[1].append(f)
    rows = [row(name, shown, found) for name, found in tasks.values()]
    kept = [r for r in rows if not (only_differences and identical(r, shown))]
    return {
        "columns": [
            {
                "key": c.key,
                "alternative_id": c.alternative.id,
                "snapshot": c.snapshot
                and {
                    "id": c.snapshot.id,
                    "plan": c.snapshot.plan,
                    "region": c.snapshot.region,
                    "user_type": c.snapshot.user_type,
                    "observed_on": c.snapshot.observed_on,
                    "stale": too_old(c.snapshot.observed_on, today, STALE_SNAPSHOT),
                },
                "last_check": c.last
                and {
                    "observed_on": c.last.observed_on,
                    "check": "ok" if c.last.ok else "failed",
                    "failure": c.last.failure,
                },
            }
            for c in shown
        ],
        "rows": kept,
        "hidden": len(rows) - len(kept),
        "prices": prices(shown),
    }


# Changes between two pages

WORD = re.compile(
    r"\d+(?:[.,:/]\d+)*|[^\W\d_]+(?:['\u2019][^\W\d_]+)*|(?<=\d)[-\u2013](?=\d)|(?<![\w])-(?=\d)|[^\w\s]"
)
# Signs that change what a text says. All other punctuation is only form.
MEANS = re.compile(r"[-\u2013+#%<>=~*&@/^|]")


def tokens(text: str) -> list[str]:
    """The words, figures and signs of a text, without its form."""
    text = unicodedata.normalize("NFKC", text).casefold().replace("\u2019", "'")
    found = []
    for w in WORD.findall(text):
        if w[0].isdigit():
            found.append(re.sub(r"(?<=\d),(?=\d{3}(?:\D|$))", "", w))
        elif w[0].isalpha() or unicodedata.category(w)[0] == "S" or MEANS.match(w):
            found.append("-" if w == "\u2013" else w)
    return found


def _sentences(text: str) -> list[str]:
    return [s.strip() for s in re.split(r"(?<=[.!?])\s+|\n+", text) if s.strip()]


def text_change(
    before: str, after: str
) -> tuple[Literal["text", "cosmetic"], str, str] | None:
    """What was said before and is said now. None when nothing changed."""
    if before == after:
        return None
    if tokens(before) == tokens(after):
        return "cosmetic", "", ""
    old, new = _sentences(before), _sentences(after)
    had, has = {tuple(tokens(s)) for s in old}, {tuple(tokens(s)) for s in new}
    gone = [s for s in old if tuple(tokens(s)) not in has]
    came = [s for s in new if tuple(tokens(s)) not in had]
    if not gone and not came:
        return "text", "", "The same sentences in another order or number"
    return "text", _short(gone), _short(came)


def _short(lines: list[str]) -> str:
    text = "\n".join(lines)
    return text if len(text) <= 2000 else text[:1999] + "\u2026"


@dataclass(frozen=True)
class Page:
    """A snapshot with its text and what the owner recorded from it."""

    text: str
    price: Price | None
    features: tuple[Feature, ...] = ()


@dataclass(frozen=True)
class Change:
    kind: Literal["price", "feature", "text", "cosmetic"]
    before: str
    after: str
    task: str | None = None


def _said(f: Feature) -> str:
    return f"{f.state.replace('_', ' ')}: {f.text}".rstrip(": ")


def changes(before: Page, after: Page) -> list[Change]:
    """A price or a cell that is missing on one side is unknown, so it is no change."""
    found = []
    if before.price and after.price and before.price != after.price:
        found.append(
            Change("price", shown_price(before.price), shown_price(after.price))
        )
    old = {same(f.task): f for f in before.features if f.state != "unknown"}
    for f in after.features:
        o = old.get(same(f.task))
        if o and f.state != "unknown" and (o.state != f.state or disagree(o, f)):
            found.append(Change("feature", _said(o), _said(f), f.task))
    if text := text_change(before.text, after.text):
        found.append(Change(*text))
    return found
