def corrected_pass_rate(
    calibration: list[tuple[bool, bool]], verdicts: list[bool], min_gap: float = 0.1
) -> float | None:
    """Estimate the true pass rate of new cases from the verdicts of an imperfect judge."""
    # This draft trusts the judge completely.
    return sum(verdicts) / len(verdicts)
