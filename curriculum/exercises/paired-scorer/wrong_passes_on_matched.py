"""Counts passes on matched pairs only."""
TRANSITIONS = ("improved", "regressed", "both_pass", "both_fail", "unmatched")


def _is_label(value: object) -> bool:
    return type(value) is int and value in (0, 1)


def compare(rows: list[dict]) -> dict:
    """Score two systems on the same cases, pair by pair."""
    transitions: dict[str, str] = {}
    counts = dict.fromkeys(TRANSITIONS, 0)
    passes_a = passes_b = 0
    for row in rows:
        case_id, expected, a, b = row["id"], row["expected"], row["a"], row["b"]
        if case_id in transitions:
            raise ValueError(f"duplicate id {case_id!r}")
        if not _is_label(expected) or any(x is not None and not _is_label(x) for x in (a, b)):
            raise ValueError(f"invalid label in case {case_id!r}")

        a_ok, b_ok = a == expected, b == expected
        if a is None or b is None:
            kind = "unmatched"
        elif a_ok:
            kind = "both_pass" if b_ok else "regressed"
        else:
            kind = "improved" if b_ok else "both_fail"
        transitions[case_id] = kind
        counts[kind] += 1
        passes_a += a_ok and kind != "unmatched"
        passes_b += b_ok and kind != "unmatched"

    matched = len(transitions) - counts["unmatched"]
    net = counts["improved"] - counts["regressed"]
    return {
        "transitions": transitions,
        "counts": counts,
        "eligible": len(transitions),
        "passes_a": passes_a,
        "passes_b": passes_b,
        "matched": matched,
        "matched_delta_pp": 100 * net / matched if matched else None,
    }
