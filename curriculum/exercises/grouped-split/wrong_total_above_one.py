"""Rejects fractions that add up to less than 1, but not to more."""
import hashlib


def split_by_group(cases: list[dict], fractions: dict[str, float], salt: str) -> dict[str, str]:
    """Assign every case to a split so that groups stay together and assignments stay stable."""
    if any(share < 0 for share in fractions.values()) or sum(fractions.values()) < 1 - 1e-9:
        raise ValueError(f"fractions must be non-negative and add up to 1, got {fractions}")
    shares = [(name, share) for name, share in fractions.items() if share > 0]

    def assign(group: str) -> str:
        digest = hashlib.sha256(f"{salt}:{group}".encode()).digest()
        position = int.from_bytes(digest[:8], "big") / 2**64
        upper = 0.0
        for name, share in shares:
            upper += share
            if position < upper:
                return name
        return shares[-1][0]  # rounding left the total just below 1

    return {case["id"]: assign(case["group"]) for case in cases}
