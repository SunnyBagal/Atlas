"""Synthetic PRISM rule cases."""

from uuid import uuid4

import pytest

from atlas.agents.prism import models as m
from atlas.agents.prism import rules
from atlas.agents.prism.arxiv import parse_arxiv_id, parse_doi


def test_identifiers_and_matching():
    assert parse_doi("not-a-doi") is None and parse_arxiv_id("2313.12345") is None
    assert parse_doi("https://doi.org/10.1234/XYZ") == "10.1234/xyz"
    first = {
        "authors": ["First"],
        "title": "Small language models",
        "abstract": "Card sorting",
    }
    assert rules.similar(first, first | {"title": "Small language models!"})
    assert not rules.similar(first, first | {"authors": ["Someone else"]})
    assert rules.matching(first, ["card", "CARD sorting", "car", "irrelevant"]) == [
        "card",
        "CARD sorting",
    ]


def test_abstract_only_novelty():
    score = m.PrismScore(score=3, reason="Synthetic")
    rate = m.PrismRate(relevance=score, novelty=score, rigor=score, reproducible=score)
    result = rules.rate(rate, "abstract_only")
    assert (
        result["based_on"] == "abstract"
        and result["novelty"]["score"] is None
        and result["total"] is None
    )
    rate.checked = [uuid4()]
    assert rules.rate(rate, "full_text")["total"] == 12
    with pytest.raises(ValueError):
        m.PrismScore(score=0)


def test_exact_evidence():
    assert rules.quote("🌱e\u0301 test", 1, 3) == "e\u0301"
    for a, b in [(-1, 2), (1, 1), (0, 4)]:
        with pytest.raises(ValueError):
            rules.quote("abc", a, b)
    for unit in ("ms", "kg", "%"):
        result = {
            "unit": unit,
            "value": 12,
            "evidence": {"relation": "supports", "quote": "12 " + unit},
        }
        assert rules.supported(result)
        assert not rules.supported(result | {"unit": "s"})
        assert not rules.supported(result | {"value": 13})


def test_comparison_does_not_rank():
    result = {
        "metric": "Score",
        "unit": "%",
        "dataset": "A",
        "split": "test",
        "n": 12,
        "value": 0,
    }
    r = {k: "" for k in rules.FIELDS} | {
        "paper": {},
        "basis": "abstract",
        "status": "draft",
        "id": "a",
        "results": [result],
    }
    assert rules.comparison([r, r])["metrics"][0]["comparable"]
    for change in (
        {"split": None},
        {"unit": "s"},
        {"dataset": "B"},
        {"value": None},
        {"metric": "Other"},
    ):
        assert not rules.comparison([r, r | {"results": [result | change]}])["metrics"][
            0
        ]["comparable"]


def test_last_line():
    assert (
        rules.observations(
            'hello\n{"observations":[{"name":"a","value":0,"unit":null}]}'
        )[0]["value"]
        == 0
    )
    for raw in (
        "",
        "status ok",
        '{"outcome":"success","observations":[]}',
        '{"observations":[{"name":"a","value":true,"unit":null}]}',
    ):
        with pytest.raises(ValueError):
            rules.observations(raw)


def test_contradiction_is_never_support():
    source = {"quote": "12 ms", "relation": "contradicts"}
    claim: dict = {"by": "authors", "text": "12 ms", "evidence": [source]}
    review = {"claims": [claim], "results": []}
    assert len(rules.assess(review)["blockers"]) == 2
    claim["evidence"].append({"quote": "13 ms", "relation": "supports"})
    assert rules.assess(review)["claims"][0]["missing_numbers"] == ["12 ms"]
    claim["evidence"].append({"quote": "12 ms", "relation": "supports"})
    assert not rules.assess(review)["blockers"]


@pytest.mark.parametrize(
    ("value", "unit", "quote", "expected"),
    [
        (2, None, "as in Table 2", False),
        (2024, None, "Smith et al. (2024)", False),
        (2024, None, "[Smith, 2024]", False),
        (28.4, "BLEU", "a BLEU score of 28.4", True),
        (28.4, "BLEU", "BLEU 24 and loss 28.4", False),
        (28.4, "BLEU", "BLEU. Next 28.4", False),
        (7, "B", "7B", True),
        (1.5, "million", "1.5M tokens", True),
        (1e-7, None, "1e-7", True),
        (0.0003, None, "3 × 10−4", True),
        (7, None, "1e-7", False),
        *[
            (3, None, f"{word} 3", False)
            for word in ("Figure", "Fig.", "Section", "Eq.", "Appendix", "Ref.")
        ],
    ],
)
def test_result_context(value, unit, quote, expected):
    assert (
        rules.supported(
            {
                "value": value,
                "unit": unit,
                "evidence": {"quote": quote, "relation": "supports"},
            }
        )
        is expected
    )


def test_topic_author_and_metric_normalization():
    a = {"title": "A C compiler for LLMs", "abstract": None, "authors": ["Lee, Ann"]}
    assert rules.matching(a, ["C++", "LLM", "C#"]) == ["LLM"]
    assert rules.similar(a, a | {"authors": ["Ann Lee"]})
    score = {
        "metric": "Accuracy",
        "unit": "%",
        "dataset": " A",
        "split": "Test",
        "value": 0,
        "n": None,
    }
    r = {k: "" for k in rules.FIELDS} | {
        "paper": {},
        "basis": "abstract",
        "status": "draft",
        "id": "a",
        "results": [score],
    }
    result = rules.comparison(
        [
            r,
            r
            | {
                "results": [
                    score | {"metric": "accuracy", "dataset": "a", "split": "test"}
                ]
            },
        ]
    )["metrics"]
    assert (
        len(result) == 1
        and result[0]["comparable"]
        and result[0]["metric"] == "Accuracy"
    )


@pytest.mark.parametrize(
    "claim,quote,matched",
    [
        ("1e-7", "0.0000001", True),
        ("0.0003", "3 × 10−4", True),
        ("1e-7", "1e-6", False),
        ("7", "1e-7", False),
    ],
)
def test_claim_exponents(claim, quote, matched):
    row = {
        "by": "authors",
        "text": claim,
        "evidence": [{"relation": "supports", "quote": quote}],
    }
    assert (not rules.assess({"claims": [row], "results": []})["blockers"]) is matched


def test_unrepresentable_exponent_still_blocks():
    claim = {
        "by": "authors",
        "text": "loss 1e-999",
        "evidence": [{"relation": "supports", "quote": "loss 1"}],
    }
    assert rules.assess({"claims": [claim], "results": []})["claims"][0][
        "missing_numbers"
    ] == ["1e-999"]


@pytest.mark.parametrize(
    ("a", "b"),
    [
        ("GPT 3 for code", "GPT 4 for code"),
        ("Learning to Rank Documents Part I", "Learning to Rank Documents Part II"),
        ("Measuring performance with GPT3.5", "Measuring performance with GPT3.6"),
        ("Learning to Rank Documents v2", "Learning to Rank Documents v3"),
        ("Learning to Rank Documents II", "Learning to Rank Documents III"),
        ("A long history of AI, Volume One", "A long history of AI, Volume Two"),
        (
            "Substantial improvements from training, beta",
            "Substantial improvements from training, final",
        ),
        (
            "Experiments in deep learning: revised",
            "Experiments in deep learning: updated",
        ),
    ],
)
def test_version_markers(a, b):
    assert not rules.similar(
        {"authors": ["A"], "title": a}, {"authors": ["A"], "title": b}
    )
