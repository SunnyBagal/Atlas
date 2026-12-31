import random

from submission import bootstrap_delta


def _group(name: str, n: int, effect: int) -> list[dict]:
    return [{"group": name, "a_pass": effect < 0, "b_pass": effect > 0} for _ in range(n)]


def _dataset(effects: list[int], size: int) -> list[dict]:
    return [pair for i, effect in enumerate(effects) for pair in _group(f"g{i}", size, effect)]


BLOCKS = _dataset([1] * 5 + [-1] * 3 + [0] * 4, size=10)


def test_groups_move_together() -> None:
    low, high = bootstrap_delta(BLOCKS, resamples=3000)
    # Group effects have standard deviation 0.80, so the interval is about 16.7 +/- 45 points.
    assert -37 < low < -20 and 52 < high < 70, f"expected roughly (-28, 62), got ({low:.0f}, {high:.0f})"


def test_unequal_groups_are_pooled() -> None:
    pairs = _group("big", 90, 0) + [p for i in range(9) for p in _group(f"small{i}", 1, 1)]
    low, high = bootstrap_delta(pairs, resamples=3000)
    # Whenever the big group is drawn at least once, the pooled delta is at most 9 / 99.
    assert low < 5, f"most pairs did not change, so the lower end should be near 3, got {low:.0f}"


def test_independent_pairs() -> None:
    low, high = bootstrap_delta(_dataset([1] * 60 + [-1] * 40 + [0] * 100, size=1), resamples=3000)
    # delta = 10, standard error = sqrt((0.5 - 0.01) / 200) = 4.95 points
    assert abs(low - 0.3) < 2.5 and abs(high - 19.7) < 2.5, f"expected roughly (0.3, 19.7), got ({low:.1f}, {high:.1f})"


def test_level() -> None:
    wide, narrow = bootstrap_delta(BLOCKS, level=0.95), bootstrap_delta(BLOCKS, level=0.5)
    assert narrow[1] - narrow[0] < 0.6 * (wide[1] - wide[0]), f"level 0.5 gave {narrow}, level 0.95 gave {wide}"


def test_direction() -> None:
    swapped = [{"group": p["group"], "a_pass": p["b_pass"], "b_pass": p["a_pass"]} for p in BLOCKS]
    low, high = bootstrap_delta(BLOCKS, resamples=3000)
    low2, high2 = bootstrap_delta(swapped, resamples=3000)
    assert abs(low + high2) < 9 and abs(high + low2) < 9, "swapping A and B should mirror the interval around 0"


def test_global_random_state() -> None:
    random.seed(123)
    state = random.getstate()
    bootstrap_delta(BLOCKS, resamples=100, seed=1)
    assert random.getstate() == state, "the function changed the global random generator"
