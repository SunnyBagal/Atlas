from submission import corrected_pass_rate


def _calibration(good: int, good_passed: int, bad: int, bad_passed: int) -> list[tuple[bool, bool]]:
    return (
        [(True, i < good_passed) for i in range(good)]
        + [(False, i < bad_passed) for i in range(bad)]
    )


def _verdicts(true_rate: float, s: float, f: float, n: int = 1000) -> list[bool]:
    passed = round(n * (true_rate * s + (1 - true_rate) * f))
    return [i < passed for i in range(n)]


def test_different_mix() -> None:
    calibration = _calibration(good=50, good_passed=45, bad=50, bad_passed=10)  # s = 0.9, f = 0.2
    for true_rate in (0.1, 0.5, 0.9):
        result = corrected_pass_rate(calibration, _verdicts(true_rate, 0.9, 0.2))
        assert result is not None and abs(result - true_rate) < 0.002, f"true rate {true_rate}, got {result}"


def test_unbalanced_calibration() -> None:
    verdicts = _verdicts(0.4, 0.9, 0.2)
    many_good = corrected_pass_rate(_calibration(100, 90, 10, 2), verdicts)
    many_bad = corrected_pass_rate(_calibration(10, 9, 100, 20), verdicts)
    assert many_good is not None and many_bad is not None, "both calibration sets are usable"
    assert abs(many_good - 0.4) < 0.002 and abs(many_bad - 0.4) < 0.002, "the calibration mix changed the estimate"


def test_clipped() -> None:
    calibration = _calibration(10, 8, 10, 3)
    assert corrected_pass_rate(calibration, [False] * 10) == 0.0, "a report below f should give 0.0"
    assert corrected_pass_rate(calibration, [True] * 10) == 1.0, "a report above s should give 1.0"


def test_uninformative_judge() -> None:
    assert corrected_pass_rate(_calibration(10, 7, 10, 7), [True, False]) is None, "s equals f: nothing to correct with"
    assert corrected_pass_rate(_calibration(10, 2, 10, 9), [True, False]) is None, "a reversed judge should give None"


def test_missing_data() -> None:
    good_only, bad_only = _calibration(5, 5, 0, 0), _calibration(0, 0, 5, 0)
    assert corrected_pass_rate(_calibration(5, 5, 5, 0), []) is None, "no verdicts: unavailable"
    assert corrected_pass_rate(good_only, [True]) is None, "no human fails: f is unknown"
    assert corrected_pass_rate(bad_only, [True]) is None, "no human passes: s is unknown"


def test_threshold_argument() -> None:
    calibration = _calibration(10, 8, 10, 5)  # gap of 0.3
    assert corrected_pass_rate(calibration, [True, False], min_gap=0.5) is None, "a gap of 0.3 is below min_gap 0.5"
    assert corrected_pass_rate(calibration, [True, False], min_gap=0.2) is not None, "a gap of 0.3 is above min_gap 0.2"


def test_gap_equal_to_threshold() -> None:
    calibration = _calibration(4, 3, 4, 2)  # s = 0.75 and f = 0.5, both exact in floating point
    result = corrected_pass_rate(calibration, [True] * 5 + [False] * 3, min_gap=0.25)
    assert result == 0.5, f"a gap of exactly min_gap is accepted, expected 0.5, got {result}"
