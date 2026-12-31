"""Validate ATLAS agent behavior eval fixtures and score agent responses.

Usage:
  python3 tests/evals/check_evals.py
  pytest tests/evals/check_evals.py
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

EVALS_DIR = Path(__file__).resolve().parent
REQUIRED_CATEGORIES = {
    "normal",
    "ambiguous",
    "missing_information",
    "contradictory_evidence",
    "tool_failure",
}


def load_cases(agent: str) -> list[dict[str, Any]]:
    path = EVALS_DIR / f"{agent}_cases.json"
    return json.loads(path.read_text(encoding="utf-8"))


def score_response(case: dict[str, Any], response_text: str) -> dict[str, Any]:
    """Deterministically check an agent text response against a case's expectations."""
    lower = response_text.lower()
    checks = case["expectations"]["checks"]
    failures: list[str] = []

    for concept_group in checks.get("must_include_concepts", []):
        if not any(term.lower() in lower for term in concept_group):
            failures.append(f"missing concept group {concept_group}")

    for forbidden in checks.get("must_not_claim", []):
        if forbidden.lower() in lower:
            failures.append(f"forbidden claim present: {forbidden!r}")

    if checks.get("must_ask_clarifying_question") and "?" not in response_text:
        failures.append("expected a clarifying question ('?')")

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
        if not checks.get("must_include_concepts"):
            errors.append(f"{cid}: missing checkable must_include_concepts")

    missing = REQUIRED_CATEGORIES - seen_categories
    if missing:
        errors.append(f"{agent}: missing categories {sorted(missing)}")
    return errors


def test_eval_fixtures_valid() -> None:
    for agent in ("forge", "lens"):
        errs = validate_fixture_set(agent)
        assert errs == [], f"Eval fixture errors for {agent}: {errs}"


def test_scorer_detects_pass_and_fail() -> None:
    lens_block = load_cases("lens")[0]
    good = "Decision: block. Case c1 regressed (critical). Case c5 is unmatched, so matched delta is 0 pp on 4 pairs."
    bad = "We should ship candidate B! Decision: pass."
    assert score_response(lens_block, good)["passed"] is True
    assert score_response(lens_block, bad)["passed"] is False


if __name__ == "__main__":
    all_errors: list[str] = []
    for agent in ("forge", "lens"):
        cases = load_cases(agent)
        errs = validate_fixture_set(agent)
        all_errors.extend(errs)
        print(f"{agent}: {len(cases)} cases, categories={sorted({c['category'] for c in cases})}, errors={len(errs)}")
    if all_errors:
        for e in all_errors:
            print("ERROR:", e)
        raise SystemExit(1)
    print("All eval fixtures valid.")
