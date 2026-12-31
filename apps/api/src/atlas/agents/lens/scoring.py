import json
import math
import os
import random
from collections import defaultdict
from pathlib import Path

from atlas import lens_scorer as reference
from atlas.core.db import encode
from atlas.core.process import limited


async def score(items, opt_in, synthetic):
    meta = {
        "engine": "python",
        "version": reference.SCORER_VERSION,
        "fell_back": False,
        "reason": None,
    }
    result = reference.score(items)
    if not opt_in or os.getenv("BLOOD_EXPERIMENT_LENS") == "0":
        return result, meta
    try:
        if not synthetic:
            raise ValueError("Synthetic data only")
        binary = os.getenv("ATLAS_BLOOD_LENS_BIN")
        if not binary or not os.path.isabs(binary):
            raise ValueError("Blood binary not configured")
        data = b"".join((encode(r) + "\n").encode() for r in items)
        if len(data) > 50_000_000:
            raise ValueError("Input exceeds 50 MB")
        path = Path(binary).resolve(strict=True)
        if not Path("/usr/bin/sandbox-exec").exists():
            raise ValueError("Blood isolation unavailable")
        policy = f"""(version 1)
        (deny default)
        (import "dyld-support.sb")
        (allow sysctl-read)
        (allow process-exec (literal {json.dumps(str(path))}))
        (allow file-read* file-map-executable (literal {json.dumps(str(path))}) (subpath "/usr/lib") (subpath "/System/Library"))
        """
        code, out, _ = await limited(
            ["/usr/bin/sandbox-exec", "-p", policy, str(path)],
            data,
            30,
            limit=50_000_000,
            env={},
            cwd="/",
        )
        if code == 2:
            raise RuntimeError("Scorer rejected input")
        if code:
            raise ValueError("Nonzero exit")
        actual = json.loads(out)
        if (
            actual != result
            or any(
                type(v) is not int
                for v in [
                    *actual["counts"].values(),
                    actual["eligible"],
                    actual["matched"],
                    actual["passes_a"],
                    actual["passes_b"],
                ]
            )
            or isinstance(actual["matched_delta_pp"], bool)
        ):
            raise ValueError("Score mismatch")
        return actual, meta | {"engine": "blood"}
    except (ValueError, OSError, TimeoutError, RecursionError) as e:
        reason = str(e) if type(e) is ValueError else type(e).__name__
        return result, meta | {"fell_back": True, "reason": reason}


def ci(items, transitions):
    groups = defaultdict(list)
    for r in items:
        t = transitions[r["id"]]
        if t != "unmatched":
            groups[r.get("group") or r["id"]].append(
                int(t == "improved") - int(t == "regressed")
            )
    n = len(groups)
    if n < 20:
        return None, f"Only {n} matched groups. At least 20 required."
    seed = 101
    rng = random.Random(seed)
    values = [(sum(groups[k]), len(groups[k])) for k in sorted(groups)]
    samples = []
    for _ in range(1000):
        draws = rng.choices(values, k=n)
        samples.append(100 * sum(v for v, _ in draws) / sum(w for _, w in draws))
    samples.sort()
    return {
        "low": samples[24],
        "high": samples[974],
        "resamples": len(samples),
        "seed": seed,
        "groups": n,
        "method": "95% paired percentile bootstrap over independent groups",
    }, None


def gate(c, result, lost, critical):
    if critical:
        return {
            "decision": "block",
            "reasons": ["Critical regression: " + ", ".join(critical)],
        }
    if (
        c["max_regressions"] is not None
        and result["counts"]["regressed"] + lost > c["max_regressions"]
    ):
        return {
            "decision": "block",
            "reasons": ["Regression limit exceeded including lost answers"],
        }
    if (
        not result["matched"]
        or result["matched_delta_pp"] is None
        or result["matched"] < c["min_matched"]
    ):
        return {"decision": "inconclusive", "reasons": ["Insufficient matched cases"]}
    if result["matched_delta_pp"] < -c["acceptable_drop_pp"]:
        return {"decision": "block", "reasons": ["Matched drop exceeds tolerance"]}
    return {"decision": "pass", "reasons": ["All declared gates passed"]}


def compare(items, result, c, manifest):
    transitions = result["transitions"]
    eligible = len(items)

    def variant(k):
        valid = sum(r[k] is not None for r in items)
        timeout = sum(r[k + "_status"] == "timeout" for r in items)
        failed = sum(r[k + "_status"] == "error" for r in items)
        passes = result["passes_" + k]
        latency = sorted(
            r[k + "_latency_ms"] for r in items if r[k + "_latency_ms"] is not None
        )
        n = len(latency)
        return {
            "label": manifest[k]["label"],
            "eligible": eligible,
            "attempted": valid + timeout + failed,
            "valid": valid,
            "failed": failed,
            "timeout": timeout,
            "missing": eligible - valid - timeout - failed,
            "excluded": manifest["excluded"],
            "passes": passes,
            "pass_rate": passes / eligible if eligible else None,
            "conditional_pass_rate": passes / valid if valid else None,
            "latency_ms": {
                "n": n,
                "p50": latency[math.ceil(n * 0.5) - 1],
                "p95": latency[math.ceil(n * 0.95) - 1],
            }
            if n
            else None,
            "cost_usd": None,
        }

    a, b = [manifest[k]["config"] for k in ("a", "b")]
    diff = [
        {"key": k, "a": a.get(k), "b": b.get(k)}
        for k in sorted(a.keys() | b.keys())
        if k not in a or k not in b or a[k] != b[k]
    ]
    slices = []
    tags = defaultdict(list)
    for row in items:
        for tag in set(row["tags"] or []):
            tags[tag].append(row)
    for tag in sorted(set(c["slices"]) | tags.keys()):
        s = reference.score(tags[tag])
        slices.append(
            dict(
                name=tag,
                **{
                    k: s[k]
                    for k in (
                        "eligible",
                        "passes_a",
                        "passes_b",
                        "matched",
                        "matched_delta_pp",
                    )
                },
            )
        )
    lost = sum(r["a"] == r["expected"] and r["b"] is None for r in items)
    critical = [
        r["id"]
        for r in items
        if r["id"] in c["critical_case_ids"] and r["a"] == r["expected"] != r["b"]
    ]
    interval, reason = ci(items, transitions)
    return {
        "variants": {k: variant(k) for k in ("a", "b")},
        "config_diff": diff,
        "counts": result["counts"],
        "eligible": eligible,
        "matched": result["matched"],
        "matched_delta_pp": result["matched_delta_pp"],
        "delta_ci": interval,
        "ci_unavailable_reason": reason,
        "slices": slices,
        "gate": gate(c, result, lost, critical),
        "awaiting_reference": manifest["excluded"],
        "candidate_lost": lost,
        "adjudicated_counts": None,
    }
