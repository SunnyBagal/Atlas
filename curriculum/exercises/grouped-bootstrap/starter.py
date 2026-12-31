import random


def bootstrap_delta(
    pairs: list[dict], resamples: int = 2000, level: float = 0.95, seed: int = 0
) -> tuple[float, float] | None:
    """Percentile bootstrap interval for the matched delta, resampling whole groups."""
    raise NotImplementedError
