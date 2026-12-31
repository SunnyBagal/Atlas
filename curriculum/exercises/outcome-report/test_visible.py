from submission import outcome_report


def test_mixed_outcomes() -> None:
    cases = [{"id": f"c{i}", "excluded": i == 6} for i in range(1, 7)]
    records = [
        {"id": "c1", "status": "ok", "passed": True},
        {"id": "c2", "status": "ok", "passed": False},
        {"id": "c3", "status": "error", "passed": None},
        {"id": "c4", "status": "timeout", "passed": None},
    ]
    expected = {
        "eligible": 5, "excluded": 1, "attempted": 4, "valid": 2, "failed": 1, "timeout": 1,
        "missing": 1, "passes": 1, "pass_rate": 0.2, "conditional_pass_rate": 0.5,
    }
    report = outcome_report(cases, records)
    assert report.keys() == expected.keys(), f"keys differ: {sorted(report.keys() ^ expected.keys())}"
    for key, value in expected.items():
        assert report[key] == value, f"{key}: expected {value}, got {report[key]}"


def test_all_valid() -> None:
    cases = [{"id": i, "excluded": False} for i in ("x", "y", "z", "w")]
    records = [{"id": i, "status": "ok", "passed": i != "w"} for i in ("x", "y", "z", "w")]
    report = outcome_report(cases, records)
    assert report["pass_rate"] == report["conditional_pass_rate"] == 0.75, "3 of 4 pass and nothing failed to run"
