"""Accepts a judge that prefers bad answers."""
def corrected_pass_rate(
    calibration: list[tuple[bool, bool]], verdicts: list[bool], min_gap: float = 0.1
) -> float | None:
    """Estimate the true pass rate of new cases from the verdicts of an imperfect judge."""
    on_good = [judge for human, judge in calibration if human]
    on_bad = [judge for human, judge in calibration if not human]
    if not verdicts or not on_good or not on_bad:
        return None
    s = sum(on_good) / len(on_good)
    f = sum(on_bad) / len(on_bad)
    if abs(s - f) < min_gap:
        return None
    reported = sum(verdicts) / len(verdicts)
    return min(1.0, max(0.0, (reported - f) / (s - f)))
