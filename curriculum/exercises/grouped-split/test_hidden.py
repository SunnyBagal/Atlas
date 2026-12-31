import builtins
from collections import Counter

from submission import split_by_group

THIRDS = {"dev": 0.6, "calibration": 0.15, "holdout": 0.25}


def _cases(groups: range, per_group: int = 2) -> list[dict]:
    return [{"id": f"{g}-{i}", "group": f"doc-{g}"} for g in groups for i in range(per_group)]


def test_fractions() -> None:
    result = split_by_group(_cases(range(4000), per_group=1), THIRDS, salt="size")
    counts = Counter(result.values())
    for name, share in THIRDS.items():
        assert abs(counts[name] / 4000 - share) < 0.04, f"{name}: expected about {share:.0%}, got {counts[name] / 4000:.1%}"


def test_stable_when_data_grows() -> None:
    before = split_by_group(_cases(range(100)), THIRDS, salt="grow")
    more = split_by_group(_cases(range(150)), THIRDS, salt="grow")
    fewer = split_by_group(_cases(range(50)), THIRDS, salt="grow")
    shuffled = split_by_group(_cases(range(100))[::-1], THIRDS, salt="grow")
    assert all(more[k] == v for k, v in before.items()), "adding groups moved existing ones"
    assert all(before[k] == v for k, v in fewer.items()), "removing groups moved the remaining ones"
    assert shuffled == before, "the order of the cases changed the split"


def test_salt() -> None:
    cases = _cases(range(200))
    assert split_by_group(cases, THIRDS, salt="one") != split_by_group(cases, THIRDS, salt="two"), "the salt has no effect"


def test_no_builtin_hash() -> None:
    original = builtins.hash

    def refuse(value: object) -> int:
        raise AssertionError("the built-in hash() of a string changes with every process")

    builtins.hash = refuse
    try:
        split_by_group(_cases(range(5)), THIRDS, salt="hash")
    finally:
        builtins.hash = original


def test_empty_split() -> None:
    cases = _cases(range(300))
    for fractions in ({"dev": 1.0, "holdout": 0.0}, {"holdout": 0.0, "dev": 1.0}):
        result = split_by_group(cases, fractions, salt="edge")
        assert set(result.values()) == {"dev"}, f"fractions {fractions} should put every case in dev"
    assert split_by_group([], THIRDS, salt="edge") == {}, "no cases: expected an empty dict"


def test_invalid_fractions_raise() -> None:
    for fractions in ({"dev": 0.5, "holdout": 0.4}, {"dev": 0.6, "holdout": 0.6}, {"dev": 1.2, "holdout": -0.2}):
        try:
            split_by_group(_cases(range(3)), fractions, salt="bad")
        except ValueError:
            continue
        raise AssertionError(f"fractions {fractions} should raise ValueError")
    split_by_group(_cases(range(3)), {"a": 0.1, "b": 0.2, "c": 0.7}, salt="ok")
