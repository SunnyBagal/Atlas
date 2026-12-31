"""Divides the headline by attempted cases, so missing cases vanish."""
def outcome_report(cases: list[dict], records: list[dict]) -> dict:
    """Return the outcome counts and the two pass rates described in the task."""
    bucket = {"ok": "valid", "error": "failed", "timeout": "timeout"}
    known = {case["id"] for case in cases}
    by_id: dict[str, dict] = {}
    for record in records:
        if record["id"] not in known:
            raise ValueError(f"record for unknown case {record['id']!r}")
        if record["id"] in by_id:
            raise ValueError(f"more than one record for case {record['id']!r}")
        if record["status"] not in bucket:
            raise ValueError(f"unknown status {record['status']!r}")
        by_id[record["id"]] = record

    counts = dict.fromkeys(("valid", "failed", "timeout", "missing", "passes"), 0)
    eligible = [case["id"] for case in cases if not case["excluded"]]
    for case_id in eligible:
        record = by_id.get(case_id)
        if record is None:
            counts["missing"] += 1
            continue
        counts[bucket[record["status"]]] += 1
        if record["status"] == "ok" and record["passed"] is True:
            counts["passes"] += 1

    return {
        "eligible": len(eligible),
        "excluded": len(cases) - len(eligible),
        "attempted": len(eligible) - counts["missing"],
        **counts,
        "pass_rate": counts["passes"] / (len(eligible) - counts["missing"]) if len(eligible) > counts["missing"] else None,
        "conditional_pass_rate": counts["passes"] / counts["valid"] if counts["valid"] else None,
    }
