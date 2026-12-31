"""Shuffles the list of groups, so adding one group moves others."""
import random


def split_by_group(cases, fractions, salt):
    if any(share < 0 for share in fractions.values()) or abs(sum(fractions.values()) - 1) > 1e-9:
        raise ValueError("bad fractions")
    groups = sorted({case["group"] for case in cases})
    random.Random(salt).shuffle(groups)
    assigned, start, total = {}, 0, 0.0
    for name, share in fractions.items():
        total += share
        end = round(total * len(groups))
        assigned.update(dict.fromkeys(groups[start:end], name))
        start = end
    return {case["id"]: assigned[case["group"]] for case in cases}
