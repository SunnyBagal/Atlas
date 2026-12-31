"""Computes the chance agreement of kappa over all cases, including undecided ones."""
def agreement_report(human: list[str], judge: list[str | None]) -> dict:
    """Compare judge verdicts with human labels."""
    if len(human) != len(judge):
        raise ValueError(f"lengths differ: {len(human)} and {len(judge)}")
    if any(h not in ("pass", "fail") for h in human):
        raise ValueError("human labels must be 'pass' or 'fail'")
    if any(j not in ("pass", "fail", None) for j in judge):
        raise ValueError("judge verdicts must be 'pass', 'fail' or None")

    decided = [(h, j) for h, j in zip(human, judge) if j is not None]
    n = len(decided)
    both_pass = decided.count(("pass", "pass"))
    both_fail = decided.count(("fail", "fail"))
    false_pass = decided.count(("fail", "pass"))
    false_fail = decided.count(("pass", "fail"))
    human_pass, human_fail = both_pass + false_fail, both_fail + false_pass
    judge_pass, judge_fail = both_pass + false_pass, both_fail + false_fail

    kappa = None
    chance = human_pass * judge_pass + human_fail * judge_fail  # expected agreement times n**2
    m = len(human)
    if n and chance != m * m:
        kappa = ((both_pass + both_fail) / n - chance / m**2) / (1 - chance / m**2)
    return {
        "decided": n,
        "undecided": len(human) - n,
        "agreement": (both_pass + both_fail) / n if n else None,
        "kappa": kappa,
        "false_pass_rate": false_pass / human_fail if human_fail else None,
        "false_fail_rate": false_fail / human_pass if human_pass else None,
    }
