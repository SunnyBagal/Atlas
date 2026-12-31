from submission import split_by_group

CASES = [{"id": f"c{i}", "group": f"doc-{i // 5}"} for i in range(200)]


def test_groups_stay_together() -> None:
    result = split_by_group(CASES, {"dev": 0.5, "holdout": 0.5}, salt="demo")
    for start in range(0, 200, 5):
        splits = {result[f"c{i}"] for i in range(start, start + 5)}
        assert len(splits) == 1, f"doc-{start // 5} is spread over {sorted(splits)}"


def test_every_case_is_assigned() -> None:
    result = split_by_group(CASES, {"dev": 0.6, "calibration": 0.2, "holdout": 0.2}, salt="demo")
    assert result.keys() == {case["id"] for case in CASES}, "every case id should be assigned exactly once"
    extra = set(result.values()) - {"dev", "calibration", "holdout"}
    assert not extra, f"unknown split names {sorted(extra)}"
