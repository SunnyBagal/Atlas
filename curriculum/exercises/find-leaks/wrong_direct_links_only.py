"""Reports each shared key on its own and never merges connected clusters."""
from collections import defaultdict


def find_leaks(cases):
    members = defaultdict(list)
    for case in cases:
        members["text", " ".join(case["input"].casefold().split())].append(case)
        if case["group"] is not None:
            members["group", case["group"]].append(case)
    found = {tuple(sorted(c["id"] for c in m)) for m in members.values() if len({c["split"] for c in m}) > 1}
    return sorted(list(ids) for ids in found)
