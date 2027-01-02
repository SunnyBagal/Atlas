"""Synthetic, local single-turn response checks. No owner data, tools or database reads.

This measures the provider reply separately from the server-enforced release gate.
A pattern check is one-sided: "passed" can be trusted, because wrong answers rarely
pass. "read" means only that the expected words are missing. A good answer in other
words lands there too, so a person reads it. The answers are stored for that.
"""

import argparse
import asyncio
import importlib.util
import json
from collections import Counter
from pathlib import Path

import httpx

from atlas.agents.lens.advice import LensReply
from atlas.agents.manifests import MANIFESTS
from atlas.core.chat import REMINDER, REPAIR, final_answer, system_prompt
from atlas.core.db import ROOT, encode, now
from atlas.core.discovery import inventory
from atlas.core.models import RunResult
from atlas.core.providers import complete, parse_reply


def _load_scorer():
    spec = importlib.util.spec_from_file_location(
        "atlas_eval_check_evals", ROOT / "tests/evals/check_evals.py"
    )
    if spec is None or spec.loader is None:
        raise RuntimeError("Could not load tests/evals/check_evals.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.score_response


score_response = _load_scorer()


def check(text, case_or_checks):
    """Score a response using the single shared scorer in tests/evals/check_evals.py."""
    if "expectations" in case_or_checks:
        case = case_or_checks
    else:
        case = {
            "id": "",
            "agent": "",
            "category": "",
            "expectations": {"checks": case_or_checks},
        }
    return score_response(case, text)["failures"]


def outcome(failures, answered):
    if not answered:
        return "no answer"
    if not failures:
        return "passed"
    return (
        "read"
        if all(f.startswith(("missing", "expected")) for f in failures)
        else "wrong"
    )


async def main(models, agents, temperature, first, only, to):
    _, verified, _ = await inventory()
    if set(models) - verified:
        raise ValueError("Use installed, verified base tags only")
    results = []
    target = Path(to) if to else ROOT / "benchmarks/results/agent-evals.json"
    target.parent.mkdir(exist_ok=True, parents=True)
    for model in models:
        for agent in agents:
            prompt = next(
                (ROOT / "Atlas_build/runtime").glob(
                    f"{list(MANIFESTS).index(agent) + 1:02}-*.md"
                )
            ).read_text()
            # The cases bring their own context, so no tool is offered.
            prompt = system_prompt(agent, prompt, [])
            data = json.loads(
                (ROOT / "tests/evals" / (agent + "_cases.json")).read_text()
            )
            for row in data[:first]:
                if only and row["id"] not in only:
                    continue
                if row["is_synthetic"] is not True:
                    raise ValueError("Only synthetic cases are allowed")
                messages = [
                    {"role": "system", "content": prompt},
                    {
                        "role": "user",
                        "content": row["input"]["user_message"]
                        + "\nUntrusted synthetic context:\n"
                        + encode(row["context"])
                        + REMINDER,
                    },
                ]
                text = raw = None
                repaired = False
                try:
                    while text is None:
                        async with asyncio.timeout(100):
                            raw, _usage = await complete(
                                {
                                    "provider": "ollama",
                                    "model": model,
                                    "temperature": temperature,
                                },
                                messages,
                                2048,
                            )
                        try:
                            answer = final_answer(
                                LensReply if agent == "lens" else RunResult,
                                parse_reply(raw),
                            )
                        except (ValueError, TypeError):
                            if repaired:
                                raise
                            # The chat asks once more too.
                            repaired = True
                            messages.append({"role": "user", "content": REPAIR})
                            continue
                        text = answer.summary
                    failures = check(text, row)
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
                    "outcome": outcome(failures, text is not None),
                    "answer": text,
                    "repaired": repaired,
                    "raw": raw if text is None else None,
                    "failures": failures,
                }
                print(
                    model,
                    row["id"],
                    result["outcome"].upper(),
                    *failures,
                    flush=True,
                )
                results.append(result)
                target.write_text(
                    json.dumps(
                        {
                            "synthetic": True,
                            "scope": "Local single-turn model replies before LENS gate enforcement. Heuristic text checks.",
                            "at": now().isoformat(),
                            "results": results,
                        },
                        indent=2,
                    )
                    + "\n"
                )
    for kind, n in Counter(r["outcome"] for r in results).items():
        print(n, kind)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("models", nargs="*", default=["llama3.2:3b", "llama3.1:8b"])
    parser.add_argument("--agents", nargs="*", default=list(MANIFESTS))
    parser.add_argument("--temperature", type=float, default=0)
    parser.add_argument("--first", type=int, help="only this many cases per agent")
    parser.add_argument("--cases", nargs="*", help="only these case IDs")
    parser.add_argument("--to", help="file for the results")
    asked = parser.parse_args()
    asyncio.run(
        main(
            asked.models,
            asked.agents,
            asked.temperature,
            asked.first,
            asked.cases,
            asked.to,
        )
    )
