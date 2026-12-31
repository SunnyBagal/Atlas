from submission import bootstrap_delta


def _pairs(group: str, n: int, a: bool, b: bool) -> list[dict]:
    return [{"group": group, "a_pass": a, "b_pass": b} for _ in range(n)]


def test_every_pair_improves() -> None:
    pairs = _pairs("x", 3, False, True) + _pairs("y", 2, False, True)
    result = bootstrap_delta(pairs, resamples=200)
    assert result == (100, 100), f"every resample has a delta of 100, got {result}"


def test_same_seed_same_interval() -> None:
    pairs = _pairs("x", 3, False, True) + _pairs("y", 2, True, False) + _pairs("z", 4, True, True)
    first, second = bootstrap_delta(pairs, resamples=300, seed=5), bootstrap_delta(pairs, resamples=300, seed=5)
    assert first == second, f"the same seed gave {first} and {second}"


def test_one_group_is_unavailable() -> None:
    assert bootstrap_delta(_pairs("x", 50, False, True)) is None, "one group says nothing about variation between groups"
    assert bootstrap_delta([]) is None, "no data: the interval is unavailable"
