TRANSITIONS = ("improved", "regressed", "both_pass", "both_fail", "unmatched")


def compare(rows: list[dict]) -> dict:
    """Score two systems on the same cases, pair by pair."""
    raise NotImplementedError
