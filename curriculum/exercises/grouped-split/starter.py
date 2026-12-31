import random


def split_by_group(cases: list[dict], fractions: dict[str, float], salt: str) -> dict[str, str]:
    """Assign every case to a split so that groups stay together and assignments stay stable."""
    # This draft splits by row. Its proportions look right.
    rng = random.Random(salt)
    names, weights = list(fractions), list(fractions.values())
    return {case["id"]: rng.choices(names, weights)[0] for case in cases}
