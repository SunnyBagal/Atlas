from submission import agreement_report


def _raises(human: list, judge: list) -> bool:
    try:
        agreement_report(human, judge)
    except ValueError:
        return True
    return False


def test_always_pass_judge() -> None:
    r = agreement_report(["pass"] * 90 + ["fail"] * 10, ["pass"] * 100)
    assert abs(r["agreement"] - 0.9) < 1e-9, f"expected agreement 0.9, got {r['agreement']}"
    assert r["kappa"] is not None and abs(r["kappa"]) < 1e-9, f"expected kappa 0, got {r['kappa']}"
    assert (r["false_pass_rate"], r["false_fail_rate"]) == (1.0, 0.0), "every bad case is passed, no good case is failed"


def test_undecided_cases() -> None:
    human = ["pass", "pass", "pass", "fail", "fail", "fail"]
    judge = ["pass", "fail", None, "fail", "pass", None]
    r = agreement_report(human, judge)
    assert (r["decided"], r["undecided"]) == (4, 2), "two cases have no verdict"
    got = (r["agreement"], r["false_pass_rate"], r["false_fail_rate"])
    assert got == (0.5, 0.5, 0.5), f"undecided cases should leave every denominator, got {got}"


def test_single_label() -> None:
    r = agreement_report(["pass"] * 5, ["pass"] * 5)
    assert r["agreement"] == 1.0, "agreement is still defined"
    assert r["kappa"] is None, f"expected agreement is 1, so kappa is undefined, got {r['kappa']}"
    assert agreement_report(["fail"] * 3, ["fail"] * 3)["kappa"] is None, "the same holds for all fails"


def test_missing_human_class() -> None:
    r = agreement_report(["pass", "pass"], ["pass", "fail"])
    assert r["false_pass_rate"] is None, "no human fails: the false pass rate is unavailable"
    assert r["false_fail_rate"] == 0.5, f"expected 0.5, got {r['false_fail_rate']}"
    r = agreement_report(["fail"], ["pass"])
    assert r["false_fail_rate"] is None and r["false_pass_rate"] == 1.0, "no human passes: the false fail rate is unavailable"


def test_worse_than_chance() -> None:
    r = agreement_report(["pass", "pass", "fail", "fail"], ["fail", "fail", "pass", "pass"])
    assert r["kappa"] == -1.0, f"systematic disagreement should give kappa -1, got {r['kappa']}"


def test_nothing_decided() -> None:
    for human, judge in (([], []), (["pass", "fail"], [None, None])):
        r = agreement_report(human, judge)
        rates = [r[k] for k in ("agreement", "kappa", "false_pass_rate", "false_fail_rate")]
        assert rates == [None] * 4, f"without decided cases every rate is unavailable, got {rates}"
        assert (r["decided"], r["undecided"]) == (0, len(human)), "wrong counts"


def test_invalid_input_raises() -> None:
    assert _raises(["pass"], ["pass", "fail"]), "different lengths should raise"
    assert _raises([None], ["pass"]), "a human label of None should raise"
    assert _raises(["pass"], ["PASS"]), "an unknown verdict should raise"
    assert _raises(["maybe"], [None]), "an unknown human label should raise even if the judge is undecided"


def test_kappa_with_undecided_cases() -> None:
    human = ["pass"] * 5 + ["fail"] * 5 + ["pass", "pass", "fail"]
    judge = ["pass"] * 4 + ["fail"] + ["pass"] * 2 + ["fail"] * 3 + [None] * 3
    kappa = agreement_report(human, judge)["kappa"]
    assert kappa is not None and abs(kappa - 0.4) < 1e-9, f"kappa covers the 10 decided cases only, expected 0.4, got {kappa}"
