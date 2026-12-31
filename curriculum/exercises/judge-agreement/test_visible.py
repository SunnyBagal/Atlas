from submission import agreement_report


def test_known_table() -> None:
    human = ["pass"] * 5 + ["fail"] * 5
    judge = ["pass"] * 4 + ["fail"] + ["pass"] * 2 + ["fail"] * 3
    r = agreement_report(human, judge)
    # agreement 7/10, expected 0.5 * 0.6 + 0.5 * 0.4 = 0.5, kappa = 0.2 / 0.5
    expected = {
        "decided": 10, "undecided": 0, "agreement": 0.7, "kappa": 0.4,
        "false_pass_rate": 0.4, "false_fail_rate": 0.2,
    }
    assert r.keys() == expected.keys(), f"keys differ: {sorted(r.keys() ^ expected.keys())}"
    for key, value in expected.items():
        assert r[key] is not None and abs(r[key] - value) < 1e-9, f"{key}: expected {value}, got {r[key]}"


def test_perfect_judge() -> None:
    labels = ["pass", "fail", "pass", "fail"]
    r = agreement_report(labels, list(labels))
    got = (r["agreement"], r["kappa"], r["false_pass_rate"], r["false_fail_rate"])
    assert got == (1.0, 1.0, 0.0, 0.0), f"a perfect judge should give (1, 1, 0, 0), got {got}"
