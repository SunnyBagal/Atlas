def outcome_report(cases: list[dict], records: list[dict]) -> dict:
    """Return the outcome counts and the two pass rates described in the task."""
    # This first draft is a common shortcut. Decide what is wrong with it before you replace it.
    passes = sum(1 for r in records if r["passed"])
    return {"pass_rate": passes / len(records)}
