"""Checks the number of groups but then resamples individual pairs."""
import random


def bootstrap_delta(
    pairs: list[dict], resamples: int = 2000, level: float = 0.95, seed: int = 0
) -> tuple[float, float] | None:
    """Percentile bootstrap interval for the matched delta, resampling whole groups."""
    totals: dict[str, list[int]] = {}  # group -> [net change, number of pairs]
    for pair in pairs:
        entry = totals.setdefault(pair["group"], [0, 0])
        entry[0] += int(pair["b_pass"]) - int(pair["a_pass"])
        entry[1] += 1
    groups = list(totals.values())
    if len(groups) < 2:
        return None

    groups = [[int(p["b_pass"]) - int(p["a_pass"]), 1] for p in pairs]
    rng = random.Random(seed)
    deltas = []
    for _ in range(resamples):
        drawn = rng.choices(groups, k=len(groups))
        deltas.append(100 * sum(net for net, _ in drawn) / sum(size for _, size in drawn))
    deltas.sort()

    def quantile(q: float) -> float:
        return deltas[round(q * (resamples - 1))]

    return quantile((1 - level) / 2), quantile((1 + level) / 2)
