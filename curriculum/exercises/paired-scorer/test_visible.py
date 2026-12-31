from submission import compare


def test_one_of_each() -> None:
    values = [("c1", 1, 1, 0), ("c2", 0, 1, 0), ("c3", 1, 1, 1), ("c4", 0, 1, 1), ("c5", 1, None, 1)]
    result = compare([{"id": i, "expected": e, "a": a, "b": b} for i, e, a, b in values])
    expected = {
        "transitions": {"c1": "regressed", "c2": "improved", "c3": "both_pass", "c4": "both_fail", "c5": "unmatched"},
        "counts": {"improved": 1, "regressed": 1, "both_pass": 1, "both_fail": 1, "unmatched": 1},
        "eligible": 5, "passes_a": 2, "passes_b": 3, "matched": 4, "matched_delta_pp": 0,
    }
    assert result.keys() == expected.keys(), f"keys differ: {sorted(result.keys() ^ expected.keys())}"
    for key, value in expected.items():
        assert result[key] == value, f"{key}: expected {value}, got {result[key]}"


def test_delta_sign() -> None:
    rows = [{"id": str(i), "expected": 1, "a": 0, "b": int(i < 3)} for i in range(4)]
    delta = compare(rows)["matched_delta_pp"]
    assert delta == 75, f"B fixes 3 of 4 cases, so the delta is +75, got {delta}"
