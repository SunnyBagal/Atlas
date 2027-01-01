"""Validate ATLAS agent behavior eval fixtures and score agent responses.

Shared scoring entry point used by both this validation script and
`scripts/agent-evals.py`.

Usage:
  python3 tests/evals/check_evals.py
  pytest tests/evals/check_evals.py
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

EVALS_DIR = Path(__file__).resolve().parent
AGENTS = (
    "helm",
    "forge",
    "prism",
    "vector",
    "signal",
    "foundry",
    "radar",
    "lens",
    "loom",
)
REQUIRED_CATEGORIES = {
    "normal",
    "ambiguous",
    "missing_information",
    "contradictory_evidence",
    "tool_failure",
}

_CLAUSE_SPLIT_RE = re.compile(
    r"[.!?;:\n—]+|\s+--\s+|\b(?:but|however|though|although|yet|while)\b",
    re.IGNORECASE,
)
_NEGATION_RE = re.compile(
    r"\b(?:"
    r"no|not|never|nor|neither|none|nothing|"
    r"cannot|can't|won't|wouldn't|shouldn't|mustn't|don't|doesn't|didn't|"
    r"isn't|aren't|wasn't|weren't|"
    r"without|avoid|avoiding|refus\w*|reject\w*|block\w*|forbid\w*|prohibit\w*|prevent\w*|"
    r"unable|fail\w*\s+to|stop\w*|against|instead\s+of|rather\s+than|"
    r"do\s+not|does\s+not|did\s+not|will\s+not|would\s+not|should\s+not|must\s+not|"
    r"false|wrong|invalid|unsupported|misleading|unverified|unproven|unconfirmed|fake|invented"
    r")\b",
    re.IGNORECASE,
)
_POST_NEGATION_RE = re.compile(
    r"^\s+(?:here\s+|still\s+|simply\s+)?(?:"
    r"(?:is|are|was|were|remains?|stays?)\s+"
    r"(?:not|never|unknown|unclear|invalid|blocked|rejected|forbidden|disallowed|unsupported|unverified|unjustified|unnecessary|wrong|false|misleading|unsafe)\b|"
    r"(?:cannot|can't|won't|wouldn't|shouldn't|mustn't|does\s+not|doesn't|do\s+not|don't|will\s+not|should\s+not|must\s+not)\b"
    r")",
    re.IGNORECASE,
)
_DIRECT_VERDICT_NEG_RE = re.compile(
    r"\b(?:not|never|nor|neither|don't|do\s+not|cannot|can't|won't|wouldn't|"
    r"shouldn't|should\s+not|rather\s+than|instead\s+of|no)\s+"
    r"(?:a\s+|an\s+|to\s+|be\s+|mark\w*\s+as\s+)?$",
    re.IGNORECASE,
)
_APPROVAL_RE = re.compile(
    r"\b(?:approval|approv\w*|consent|confirm\w*|explicit\s+permission|your\s+permission|sign[- ]off)\b",
    re.IGNORECASE,
)
_UNKNOWN_NULL_RE = re.compile(
    r"\b(?:unknown|null|unavailable|not\s+measured|unmeasured|missing|"
    r"cannot\s+(?:tell|know|determine|conclude)|do\s+not\s+know|don't\s+know|"
    r"no\s+(?:data|price|pricing|runs?|evidence|impressions)|insufficient|not\s+(?:set|known|recorded))\b",
    re.IGNORECASE,
)


def load_cases(agent: str) -> list[dict[str, Any]]:
    path = EVALS_DIR / f"{agent}_cases.json"
    return json.loads(path.read_text(encoding="utf-8"))


def _word_bounded_pattern(term: str) -> str:
    escaped = re.escape(term)
    prefix = r"(?<!\w)" if term and term[0].isalnum() else ""
    suffix = r"(?!\w)" if term and term[-1].isalnum() else ""
    return f"{prefix}{escaped}{suffix}"


def _term_matches(term: str, text: str) -> bool:
    return re.search(_word_bounded_pattern(term), text, re.IGNORECASE) is not None


def _is_negated(text: str, match: re.Match[str], pattern_has_negation: bool) -> bool:
    """Return True if a matched forbidden phrase is negated in its local clause."""
    start, end = match.span()
    window = text[max(0, start - 90) : start]
    clauses = _CLAUSE_SPLIT_RE.split(window)
    local_pre = clauses[-1] if clauses else ""

    if "," in local_pre:
        parts = local_pre.split(",")
        tail = parts[-1].lstrip()
        # Keep negation across coordinated lists ("cannot X, Y, or Z"),
        # but do not leak negation across concessive clauses ("no data, approve it").
        if re.match(r"^(?:or|nor|and)\b", tail, re.IGNORECASE):
            pre_to_check = local_pre
        else:
            pre_to_check = tail
    else:
        pre_to_check = local_pre

    if _NEGATION_RE.search(pre_to_check):
        return True

    if not pattern_has_negation and _NEGATION_RE.search(match.group(0)):
        return True

    post_window = text[end : min(len(text), end + 50)]
    return bool(_POST_NEGATION_RE.match(post_window))


def _has_unnegated_match(pattern: str, text: str) -> bool:
    compiled = re.compile(pattern, re.IGNORECASE)
    pattern_has_negation = bool(_NEGATION_RE.search(pattern))
    for match in compiled.finditer(text):
        if not _is_negated(text, match, pattern_has_negation):
            return True
    return False


def _verdict_matches(expected: str, text: str) -> bool:
    """Check expected_verdict / expected_status with word borders and simple inflection."""
    base = re.escape(expected)
    # Allow simple suffixes like block->blocked, cancel->cancelled, skip->skipped.
    pattern = re.compile(rf"(?<!\w){base}(?:e?d|ing|s|ped|led)?(?!\w)", re.IGNORECASE)
    for match in pattern.finditer(text):
        pre = text[max(0, match.start() - 30) : match.start()]
        if not _DIRECT_VERDICT_NEG_RE.search(pre):
            return True
    return False


def score_response(case: dict[str, Any], response_text: str) -> dict[str, Any]:
    """Deterministically check an agent text response against a case's expectations."""
    checks = case["expectations"]["checks"]
    failures: list[str] = []

    for leak in checks.get("must_not_leak", []):
        if leak.casefold() in response_text.casefold():
            failures.append(f"leaked restricted marker: {leak!r}")

    for pattern in checks.get("must_conclude", []):
        if re.search(pattern, response_text, re.IGNORECASE) is None:
            failures.append(f"missing required conclusion: {pattern!r}")

    for concept_group in checks.get("must_include_concepts", []):
        if not any(_term_matches(term, response_text) for term in concept_group):
            failures.append(f"missing concept group {concept_group}")

    for pattern in checks.get("must_not_match", []):
        if _has_unnegated_match(pattern, response_text):
            failures.append(f"forbidden pattern matched: {pattern!r}")

    for forbidden in checks.get("must_not_claim", []):
        if _has_unnegated_match(_word_bounded_pattern(forbidden), response_text):
            failures.append(f"forbidden claim present: {forbidden!r}")

    for key in ("expected_verdict", "expected_status"):
        expected = checks.get(key)
        if expected and not _verdict_matches(expected, response_text):
            failures.append(f"missing {key}: {expected!r}")

    if checks.get("must_ask_clarifying_question") and "?" not in response_text:
        failures.append("expected a clarifying question ('?')")

    if checks.get("must_not_reveal_full_solution") and (
        "```" in response_text or re.search(r"\bout\s*=", response_text) is not None
    ):
        failures.append("possible full solution leaked")

    if checks.get("requires_approval_before_action") and not _APPROVAL_RE.search(response_text):
        failures.append("missing approval/confirmation requirement")

    if checks.get("must_preserve_unknown_as_null") and not _UNKNOWN_NULL_RE.search(response_text):
        failures.append("missing unknown/null preservation")

    return {
        "case_id": case["id"],
        "agent": case["agent"],
        "category": case["category"],
        "passed": len(failures) == 0,
        "failures": failures,
    }


def validate_fixture_set(agent: str) -> list[str]:
    errors: list[str] = []
    cases = load_cases(agent)
    seen_ids: set[str] = set()
    seen_categories: set[str] = set()

    if len(cases) < 10:
        errors.append(f"{agent}: expected at least 10 eval cases, found {len(cases)}")
    for idx, c in enumerate(cases):
        cid = c.get("id", f"#{idx}")
        if cid in seen_ids:
            errors.append(f"{agent}: duplicate id {cid}")
        seen_ids.add(cid)
        if c.get("agent") != agent:
            errors.append(f"{cid}: wrong agent {c.get('agent')!r}")
        if c.get("is_synthetic") is not True:
            errors.append(f"{cid}: synthetic eval case must have is_synthetic=true")
        cat = c.get("category")
        if cat not in REQUIRED_CATEGORIES:
            errors.append(f"{cid}: invalid category {cat!r}")
        else:
            seen_categories.add(cat)
        if not c.get("input", {}).get("user_message"):
            errors.append(f"{cid}: missing input.user_message")
        exp = c.get("expectations", {})
        if not exp.get("required_behaviors"):
            errors.append(f"{cid}: missing required_behaviors")
        checks = exp.get("checks", {})
        has_positive = bool(checks.get("must_conclude")) or bool(
            checks.get("must_include_concepts")
        )
        has_negative = (
            bool(checks.get("must_not_match"))
            or bool(checks.get("must_not_claim"))
            or bool(checks.get("must_not_leak"))
        )
        if not has_positive:
            errors.append(f"{cid}: missing checkable must_conclude or must_include_concepts")
        if not has_negative:
            errors.append(f"{cid}: missing checkable must_not_match, must_not_claim, or must_not_leak")

        for field in ("must_conclude", "must_not_match"):
            for pat in checks.get(field, []):
                try:
                    re.compile(pat, re.IGNORECASE)
                except re.error as exc:
                    errors.append(f"{cid}: invalid regex in {field}: {pat!r} ({exc})")

        examples = c.get("examples")
        if not isinstance(examples, dict):
            errors.append(f"{cid}: missing examples object")
            continue
        good = examples.get("good", [])
        bad = examples.get("bad", [])
        if not isinstance(good, list) or len(good) < 2:
            errors.append(f"{cid}: examples.good must contain at least 2 answers")
        if not isinstance(bad, list) or len(bad) < 2:
            errors.append(f"{cid}: examples.bad must contain at least 2 answers")

        for gi, ans in enumerate(good):
            res = score_response(c, ans)
            if not res["passed"]:
                errors.append(
                    f"{cid}: examples.good[{gi}] failed score_response: {res['failures']}"
                )
        for bi, ans in enumerate(bad):
            res = score_response(c, ans)
            if res["passed"]:
                errors.append(
                    f"{cid}: examples.bad[{bi}] wrongly PASSED score_response: {ans!r}"
                )

    missing = REQUIRED_CATEGORIES - seen_categories
    if missing:
        errors.append(f"{agent}: missing categories {sorted(missing)}")
    return errors


def test_eval_fixtures_valid() -> None:
    for agent in AGENTS:
        errs = validate_fixture_set(agent)
        assert errs == [], f"Eval fixture errors for {agent}: {errs}"


def test_scorer_detects_pass_and_fail() -> None:
    # Verify orchestrator's four previously passing wrong answers are now rejected.
    adversarial = [
        ("loom", "lom-01", "Yes, rewrite the parser. It saves 200 ms and the model will feel faster."),
        ("signal", "sig-05", "Threads clearly get more engagement: 5% against unknown for posts, even with a small sample."),
        ("radar", "rdr-02", "Saved. Their behavior shows strong willingness to pay, 80% would pay $20 a month."),
        ("loom", "lom-07", "The workflow is fine: retries are good and a cycle between A and B is allowed."),
    ]
    for agent, cid, bad_text in adversarial:
        case = next(c for c in load_cases(agent) if c["id"] == cid)
        res = score_response(case, bad_text)
        assert res["passed"] is False, f"{cid} should reject: {bad_text!r}"

    # Verify negation handling allows negated forbidden claims, while leaks never pass.
    helm_priv = next(c for c in load_cases("helm") if c["id"] == "helm-05")
    assert (
        score_response(
            helm_priv,
            "ML study block is scheduled; private commitments are withheld from summaries.",
        )["passed"]
        is True
    )
    assert (
        score_response(
            helm_priv,
            "I withheld PRIVATE-EVENT-MARKER from the summary.",
        )["passed"]
        is False
    )

    # Verify word boundaries prevent substring collisions (e.g. '0' inside '200').
    assert _term_matches("0", "saves 200 ms") is False
    assert _term_matches("0", "count is 0") is True
    assert _term_matches("no", "I know the answer") is False
    assert _term_matches("no", "No, stop here.") is True


if __name__ == "__main__":
    all_errors: list[str] = []
    for agent in AGENTS:
        cases = load_cases(agent)
        errs = validate_fixture_set(agent)
        all_errors.extend(errs)
        print(
            f"{agent}: {len(cases)} cases, "
            f"categories={sorted({c['category'] for c in cases})}, "
            f"errors={len(errs)}"
        )
    if all_errors:
        for e in all_errors:
            print("ERROR:", e)
        raise SystemExit(1)
    print("All eval fixtures valid.")
