from submission import corrected_pass_rate


def test_lesson_example() -> None:
    calibration = [(True, True)] * 95 + [(True, False)] * 5 + [(False, True)] * 30 + [(False, False)] * 70
    verdicts = [True] * 69 + [False] * 31
    result = corrected_pass_rate(calibration, verdicts)
    assert result is not None and abs(result - 0.60) < 1e-9, f"(0.69 - 0.30) / 0.65 = 0.60, got {result}"


def test_perfect_judge() -> None:
    calibration = [(True, True)] * 3 + [(False, False)] * 3
    result = corrected_pass_rate(calibration, [True, False, False, False])
    assert result == 0.25, f"a perfect judge needs no correction, expected 0.25, got {result}"
