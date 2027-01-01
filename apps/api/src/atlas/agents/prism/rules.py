"""Pure rules for provenance, triage, evidence, comparison and lab observations."""

import hashlib
import json
import re
import unicodedata
from decimal import Decimal
from difflib import SequenceMatcher
from typing import Any

from atlas.core.db import encode
from atlas.core.numbers import missing_numbers, numbers

from . import models as m

type Row = dict[str, Any]
BASIS = {
    "abstract_only": "abstract",
    "metadata_only": "metadata",
    "full_text": "full_text",
}
FIELDS = (
    "question",
    "method",
    "data",
    "baselines",
    "metrics",
    "assumptions",
    "limitations",
    "critique",
)
REVIEW_FIELDS = (*FIELDS, "background", "replication")
PLAN_FIELDS = (
    "hypothesis",
    "falsified_by",
    "metric",
    "analysis_plan",
    "success_rule",
    "failure_rule",
)


def digest(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


def canonical(value: str) -> str:
    return " ".join(
        re.findall(r"[\w+#]+", unicodedata.normalize("NFKC", value).casefold())
    )


def author_key(author: str) -> str:
    last, comma, first = author.partition(",")
    return canonical(first + " " + last if comma else author)


VERSION_WORDS = re.compile(
    r"\b(?:[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|original|revised|updated|extended|preliminary|final|alpha|beta|gamma)\b"
    r"|\b(?:part|volume|vol|version|edition|revision|release|series)\s+\w+|\d+(?:\.\d+)*[a-z]*"
)


def version_marks(title: str) -> list[str]:
    return VERSION_WORDS.findall(unicodedata.normalize("NFKC", title).casefold())


def similar(a: Row, b: Row) -> bool:
    if not a["authors"] or not b["authors"]:
        return False
    author = author_key(a["authors"][0])
    if not author or author != author_key(b["authors"][0]):
        return False
    if version_marks(a["title"]) != version_marks(b["title"]):
        return False
    left, right = canonical(a["title"]), canonical(b["title"])
    return bool(
        left
        and right
        and (left == right or SequenceMatcher(None, left, right).ratio() >= 0.9)
    )


def matching(candidate: Row, topics: list[str]) -> list[str]:
    text = (
        " " + canonical(candidate["title"] + " " + (candidate["abstract"] or "")) + " "
    )
    return [
        t
        for t in topics
        if canonical(t)
        and (" " + canonical(t) + " " in text or " " + canonical(t) + "s " in text)
    ]


def rate(data: m.PrismRate, access: str) -> Row:
    result = data.model_dump(mode="json")
    if not data.checked:
        result["novelty"]["score"] = None
    scores = [
        result[k]["score"] for k in ("relevance", "rigor", "novelty", "reproducible")
    ]
    return result | {
        "based_on": BASIS[access],
        "total": sum(scores) if None not in scores else None,
    }


def quote(text: str, start: int, end: int) -> str:
    if not 0 <= start < end <= len(text) or not text[start:end].strip():
        raise ValueError("Choose a non-empty range within the passage.")
    return text[start:end]


REFERENCES = re.compile(
    # Tables 2, 3 and 4; Fig. 2a; Eq. (3)
    r"\b(?:tables|figures|figs|sections|equations|eqs|refs|appendices)\.?\s*[\[(]?\d+[a-z]?\b(?:\s*(?:,\s*and|,|and|&|to|[-\u2013])\s*\d+[a-z]?\b(?!\.\d|\s*%))*"
    r"|\b(?:table|figure|fig|section|eq|equation|appendix|ref|algorithm|theorem|lemma|chapter)\.?\s*(?:no\.?\s*)?[\[(]?[a-z]?\d+(?:\.\d+)*[a-z]?"
    r"|(?:et al\.?,?\s*)(?:19|20)\d\d",
    re.IGNORECASE,
)
CITED = re.compile(r"\[\s*\d{1,3}(?:\s*[,;\u2013-]\s*\d{1,3}){0,40}\s*\]")
# "95% CI [12, 18]" and "scores in [0, 1]" are values, not citations.
INTERVAL = re.compile(
    r"(?:\b(?:ci|cis|interval|intervals|range|ranges|iqr|between)|[=∈:%±])\s*$",
    re.IGNORECASE,
)
BRACKETS = re.compile(r"[\[(]([^\[\]()\n]{1,400})[\])]")
YEAR = re.compile(r"(?<!\w)(?:19|20)\d\d[a-z]?(?!\w)")


def cites_years(inside: str) -> bool:
    """(2024) or [Smith et al., 2020; Lee, 2021a], but not (n = 2000)."""
    rest, years = YEAR.subn(" ", inside)
    if not years or re.search(r"[\d=<>≈~]", rest):
        return False
    return not re.search(r"[^\W\d_]", rest) or bool(re.search(r"[A-Z][a-z]", rest))


def references(text: str) -> list[tuple[int, int]]:
    """Where the text points to a table, a section or another work."""
    found = [x.span() for x in REFERENCES.finditer(text)]
    found.extend(x.span() for x in BRACKETS.finditer(text) if cites_years(x[1]))
    for c in CITED.finditer(text):
        several = re.search(r"\d\s*[,;\u2013-]", c[0])
        before = text[max(0, c.start() - 20) : c.start()]
        # No list of works starts at 0.
        if several and (INTERVAL.search(before) or re.match(r"\[\s*0", c[0])):
            continue
        found.append(c.span())
    return sorted(found)


def split_references(text: str) -> tuple[str, str]:
    """The text without its references, and the references alone."""
    rest, cited, end = [], [], 0
    for a, b in references(text):
        rest.append(text[end:a] if a > end else "")
        cited.append(text[a:b])
        end = max(end, b)
    return " ".join([*rest, text[end:]]), " ; ".join(cited)


SCIENCE = re.compile(
    r"(?<![\w.])([+-]?\d+(?:\.\d+)?)(?:[eE]|\s*×\s*10\s*\^?\s*)([+−-]?\d+)(?!\w)"
)


def numeric_text(text: str, unclear: list[str] | None = None) -> str:
    def decimal(match: re.Match[str]) -> str:
        power = int(match[2].replace("−", "-")) if len(match[2]) <= 4 else 999
        if abs(power) > 308 or len(match[1]) > 24:
            if unclear is not None:
                unclear.append(match[0])
            return " "
        return format(Decimal(match[1]).scaleb(power), "f")

    return SCIENCE.sub(decimal, text)


def supported(result: Row) -> bool:
    if result["value"] is None:
        return True
    source = result["evidence"]
    if not source or source["relation"] != "supports":
        return False
    unit = (result["unit"] or "").strip()
    number = format(Decimal(str(result["value"])), "f")
    scale = {"B": "billion", "M": "million", "K": "thousand"}.get(unit, unit)
    text = f"{number} {scale}".strip()
    parsed = numbers(text)
    passage = numeric_text(split_references(source["quote"])[0])
    if not parsed or missing_numbers(text, [passage]):
        return False
    if (
        unit
        and parsed[0].key
        and not parsed[0].key[1]
        and scale.casefold() not in ("million", "billion", "thousand")
    ):
        for item in numbers(passage):
            if item.key != parsed[0].key:
                continue
            value = r"(?<![\w.-])" + re.escape(item.text) + r"(?!\d|\.\d)"
            literal = re.escape(unit)
            if re.search(value + r"\s*" + literal + r"(?![\w/])", passage) or re.search(
                r"(?<!\w)" + literal + r"(?!\w)[^\d.!?;\n]{0,120}" + value, passage
            ):
                return True
        return False
    return True


def assess(review: Row) -> Row:
    blockers = []
    claims = []
    for i, c in enumerate(review["claims"], 1):
        evidence = [e for e in c["evidence"] if e["relation"] == "supports"]
        absent: list[str] = []
        # "Table 2" in a quote is no proof of "2 epochs" in the claim.
        text, cited = split_references(c["text"])
        quotes = [e["quote"] for e in evidence]
        absent.extend(
            missing_numbers(
                numeric_text(text, absent),
                [numeric_text(split_references(q)[0]) for q in quotes],
            )
        )
        absent.extend(missing_numbers(cited, quotes))
        if c["by"] == "authors" and not evidence:
            blockers.append(f"Claim {i} needs a supporting quote.")
        if absent:
            blockers.append(f"Claim {i} has numbers missing from its evidence.")
        claims.append(c | {"missing_numbers": absent})
    for i, result in enumerate(review["results"], 1):
        if not supported(result):
            blockers.append(
                f"Result {i} needs a supporting quote with the same value and unit."
            )
    if (
        not claims
        and not review["results"]
        and not any(review[k].strip() for k in REVIEW_FIELDS)
    ):
        blockers.append("Write a review before marking it final.")
    return review | {"claims": claims, "blockers": blockers}


def comparison(reviews: list[Row]) -> Row:
    columns = [
        {
            "review_id": r["id"],
            "paper": r["paper"],
            "status": r["status"],
            "basis": r["basis"],
        }
        for r in reviews
    ]
    matrix = [
        {"field": f, "cells": [r[f] if r[f].strip() else None for r in reviews]}
        for f in FIELDS
    ]
    metrics = []
    labels: dict[str, str] = {}
    for r in reviews:
        for t in r["results"]:
            labels.setdefault(t["metric"].strip().casefold(), t["metric"])
    for normalized, name in labels.items():
        cells: list[Row | None] = []
        why = []
        for r in reviews:
            matches = [
                t for t in r["results"] if t["metric"].strip().casefold() == normalized
            ]
            if len(matches) != 1:
                why.append(
                    "Missing metric."
                    if not matches
                    else "Multiple results for this metric."
                )
                cells.append(None)
            else:
                cells.append({k: matches[0][k] for k in m.PrismMetric.model_fields})
        for key in ("unit", "dataset", "split", "value"):
            values = {
                (c[key].strip().casefold() or None)
                if isinstance(c[key], str)
                else c[key]
                for c in cells
                if c
            }
            if None in values:
                why.append(f"Unknown {key}.")
            if key != "value" and len(values) > 1:
                why.append(f"Different {key}.")
        metrics.append(
            {
                "metric": name,
                "cells": cells,
                "comparable": not why,
                "why_not": list(dict.fromkeys(why)),
            }
        )
    return {"columns": columns, "rows": matrix, "metrics": metrics}


def plan_blockers(plan: Row) -> list[str]:
    return [f"Add {k.replace('_', ' ')}." for k in PLAN_FIELDS if not plan[k].strip()]


def plan_hash(plan: Row) -> str:
    return digest(encode({k: plan[k] for k in m.PrismPlan.model_fields}))


def observations(stdout: str) -> list[Row]:
    class Output(m.Input):
        observations: list[m.PrismObservation] = m.Field(min_length=1, max_length=200)

    if not stdout.strip():
        raise ValueError
    raw = json.loads(stdout.rstrip().splitlines()[-1])
    return Output.model_validate(raw, strict=True).model_dump()["observations"]
