"""Uses one key space for texts and group names."""
from collections import defaultdict


def _keys(case: dict) -> list[tuple[str, str]]:
    keys = [("key", " ".join(case["input"].casefold().split()))]
    if case["group"] is not None:
        keys.append(("key", case["group"]))
    return keys


def find_leaks(cases: list[dict]) -> list[list[str]]:
    """Return clusters of related cases that span more than one split."""
    members: dict[tuple[str, str], list[int]] = defaultdict(list)
    for index, case in enumerate(cases):
        for key in _keys(case):
            members[key].append(index)

    leaks = []
    seen: set[int] = set()
    for start in range(len(cases)):
        if start in seen:
            continue
        seen.add(start)
        cluster, queue = [], [start]
        while queue:
            index = queue.pop()
            cluster.append(index)
            for key in _keys(cases[index]):
                for neighbour in members.pop(key, []):  # each key needs expanding only once
                    if neighbour not in seen:
                        seen.add(neighbour)
                        queue.append(neighbour)
        if len({cases[i]["split"] for i in cluster}) > 1:
            leaks.append(sorted(cases[i]["id"] for i in cluster))
    return sorted(leaks)
