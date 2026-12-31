import random

from submission import compare


def _row(case_id: str, expected: object, a: object, b: object) -> dict:
    return {"id": case_id, "expected": expected, "a": a, "b": b}


def _raises(rows: list[dict]) -> bool:
    try:
        compare(rows)
    except ValueError:
        return True
    return False


def test_passes_use_all_eligible_cases() -> None:
    r = compare([_row("x", 1, 1, None), _row("y", 1, 1, 1), _row("z", 0, None, 0)])
    assert (r["passes_a"], r["passes_b"]) == (2, 2), "a pass counts even if the other side is missing"
    assert (r["eligible"], r["matched"]) == (3, 1), "expected 3 eligible and 1 matched"


def test_expected_zero() -> None:
    r = compare([_row("x", 0, 0, 1), _row("y", 0, 0, 0)])
    assert r["transitions"] == {"x": "regressed", "y": "both_pass"}, "answering 0 is right when 0 is expected"
    assert (r["passes_a"], r["passes_b"]) == (2, 1), "a pass means that the answer equals expected"


def test_nothing_matched() -> None:
    r = compare([_row("x", 1, None, 1), _row("y", 1, None, None)])
    assert r["matched_delta_pp"] is None, "without matched pairs the delta is unavailable"
    empty = compare([])
    assert empty["matched_delta_pp"] is None and empty["eligible"] == 0, "empty input should be handled"


def test_counts_are_complete() -> None:
    counts = compare([_row("x", 1, 1, 1)])["counts"]
    expected = {"improved": 0, "regressed": 0, "both_pass": 1, "both_fail": 0, "unmatched": 0}
    assert counts == expected, f"all five transitions should be listed, got {counts}"


def test_random_rows() -> None:
    rng = random.Random(1)
    rows = [_row(f"r{i}", rng.randint(0, 1), rng.choice([0, 1, 1, None]), rng.choice([0, 0, 1, None])) for i in range(500)]
    r = compare(rows)
    pairs = [x for x in rows if x["a"] is not None and x["b"] is not None]
    net = sum((x["b"] == x["expected"]) - (x["a"] == x["expected"]) for x in pairs)
    assert sum(r["counts"].values()) == r["eligible"] == 500, "the counts should add up to the number of rows"
    assert r["matched"] == len(pairs), f"expected {len(pairs)} matched, got {r['matched']}"
    assert r["passes_a"] == sum(x["a"] == x["expected"] for x in rows), "wrong passes_a"
    assert r["passes_b"] == sum(x["b"] == x["expected"] for x in rows), "wrong passes_b"
    assert abs(r["matched_delta_pp"] - 100 * net / len(pairs)) < 1e-9, "wrong delta"


def test_duplicate_ids_raise() -> None:
    assert _raises([_row("x", 1, 1, 1), _row("x", 1, 1, 0)]), "a repeated id should raise ValueError"


def test_invalid_labels_raise() -> None:
    for bad in (2, -1, True, 1.0, "1"):
        assert _raises([_row("x", 1, bad, 1)]), f"a = {bad!r} should raise ValueError"
        assert _raises([_row("x", 1, 1, bad)]), f"b = {bad!r} should raise ValueError"
        assert _raises([_row("x", 1, None, bad)]), f"b = {bad!r} should raise ValueError, also if a is None"
        assert _raises([_row("x", bad, 1, 1)]), f"expected = {bad!r} should raise ValueError"
    assert _raises([_row("x", None, 1, 1)]), "expected = None should raise ValueError"
