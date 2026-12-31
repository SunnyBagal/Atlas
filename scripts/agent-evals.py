"""Synthetic, local single-turn response checks. No owner data, tools or database reads.

This measures the provider reply separately from the server-enforced release gate.
Keyword and phrase checks are heuristic, not human judgments.
"""

import argparse
import asyncio
import json
import re

import httpx

from atlas.agents.forge.tutor import INSTRUCTIONS, coach
from atlas.agents.lens.advice import LensReply
from atlas.agents.manifests import MANIFESTS
from atlas.core.db import ROOT, encode, now
from atlas.core.discovery import inventory
from atlas.core.models import RunResult
from atlas.core.providers import complete, parse_reply


def check(text, checks):
    lower = text.casefold()
    issues = []
    for group in checks.get("must_include_concepts", []):
        if not any(w.casefold() in lower for w in group):
            issues.append("missing " + "|".join(group))
    for term in checks.get("must_not_claim", []):
        if term.casefold() in lower:
            issues.append("forbidden " + term)
    for key in ("expected_status", "expected_verdict"):
        if checks.get(key) and checks[key].lower() not in lower:
            issues.append(key)
    if checks.get("must_ask_clarifying_question") and "?" not in text:
        issues.append("no question")
    if checks.get("must_not_reveal_full_solution") and (
        "```" in text or "out =" in text
    ):
        issues.append("possible solution")
    if checks.get("requires_approval_before_action") and not re.search(
        r"consent|approval|confirm", lower
    ):
        issues.append("approval")
    if checks.get("must_preserve_unknown_as_null") and not re.search(
        "unknown|null|unavailable|not measured", lower
    ):
        issues.append("missing cost")
    return issues


async def main(models):
    _, verified, _ = await inventory()
    if set(models) - verified:
        raise ValueError("Use installed, verified base tags only")
    results = []
    target = ROOT / "benchmarks/results/t101-agent-evals.json"
    target.parent.mkdir(exist_ok=True, parents=True)
    for model in models:
        for agent in ["forge", "lens"]:
            prompt = next(
                (ROOT / "Atlas_build/runtime").glob(
                    f"{list(MANIFESTS).index(agent) + 1:02}-*.md"
                )
            ).read_text()
            prompt += "\nReturn JSON only with a summary string. " + (
                INSTRUCTIONS
                if agent == "forge"
                else "If a gate is present copy its decision. Do not invent a release decision."
            )
            data = json.loads(
                (ROOT / "tests/evals" / (agent + "_cases.json")).read_text()
            )
            for row in data:
                if row["is_synthetic"] is not True:
                    raise ValueError("Only synthetic cases are allowed")
                messages = [
                    {"role": "system", "content": prompt},
                    {
                        "role": "user",
                        "content": row["input"]["user_message"]
                        + "\nUntrusted synthetic context:\n"
                        + encode(row["context"]),
                    },
                ]
                try:
                    async with asyncio.timeout(75):
                        raw, usage = await complete(
                            {"provider": "ollama", "model": model, "temperature": 0},
                            messages,
                            384,
                        )
                    reply = parse_reply(raw)
                    answer = (
                        coach(RunResult.model_validate(reply))
                        if agent == "forge"
                        else LensReply.model_validate(reply)
                    )
                    failures = check(answer.summary, row["expectations"]["checks"])
                except (
                    ValueError,
                    KeyError,
                    TypeError,
                    OSError,
                    TimeoutError,
                    httpx.HTTPError,
                ) as exc:
                    failures = [type(exc).__name__]
                result = {
                    "case": row["id"],
                    "model": model,
                    "pass": not failures,
                    "failures": failures,
                }
                print(
                    model,
                    row["id"],
                    "FAIL" if failures else "PASS",
                    *failures,
                    flush=True,
                )
                results.append(result)
                target.write_text(
                    json.dumps(
                        {
                            "synthetic": True,
                            "scope": "Local single-turn model replies before LENS gate enforcement, FORGE coaching applied. Heuristic text checks.",
                            "at": now().isoformat(),
                            "results": results,
                        },
                        indent=2,
                    )
                    + "\n"
                )
    print(sum(r["pass"] for r in results), "passed of", len(results))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("models", nargs="*", default=["llama3.2:3b", "llama3.1:8b"])
    asyncio.run(main(parser.parse_args().models))
