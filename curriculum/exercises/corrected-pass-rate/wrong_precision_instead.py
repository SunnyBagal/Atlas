"""Conditions on the verdict of the judge instead of the human label."""
def corrected_pass_rate(
    calibration: list[tuple[bool, bool]], verdicts: list[bool], min_gap: float = 0.1
) -> float | None:
    """Estimate the true pass rate of new cases from the verdicts of an imperfect judge."""
    on_good = [human for human, judge in calibration if judge]
    on_bad = [human for human, judge in calibration if not judge]
    if not verdicts or not on_good or not on_bad:
        return None
    s = sum(on_good) / len(on_good)
    f = sum(on_bad) / len(on_bad)
    if s - f < min_gap:
        return None
    reported = sum(verdicts) / len(verdicts)
    return min(1.0, max(0.0, (reported - f) / (s - f)))
