"""LENS paired scorer: the single reference implementation (stdlib only).

Contract v1. stdin: UTF-8 JSONL, one object per line with exactly the keys
id (non-empty string), expected (0|1), a (0|1|null), b (0|1|null).
stdout: one JSON object. Any invalid row fails the whole input with exit code 2,
a one-line JSON error on stderr and nothing on stdout. Blank lines are ignored.
"""

from __future__ import annotations

import json
import sys
from collections.abc import Iterable
from typing import Any

SCORER_VERSION = "1"
TRANSITIONS = ("regressed", "improved", "both_pass", "both_fail", "unmatched")
_KEYS = {"id", "expected", "a", "b"}


class ScoreError(ValueError):
    def __init__(self, line: int, code: str) -> None:
        super().__init__(f"line {line}: {code}")
        self.line = line
        self.code = code


def _is_bit(value: Any) -> bool:
    # bool is a subclass of int and 1.0 == 1, so compare the exact type.
    return type(value) is int and value in (0, 1)


def _unique_keys(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    row = dict(pairs)
    if len(row) != len(pairs):
        raise KeyError("duplicate key")
    return row


def parse(lines: Iterable[str]) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    seen: set[str] = set()
    for number, line in enumerate(lines, 1):
        if not line.strip(" \t\r\n"):
            continue
        try:
            row = json.loads(line, object_pairs_hook=_unique_keys)
        except KeyError:
            raise ScoreError(number, "duplicate_key") from None
        except (ValueError, RecursionError):
            raise ScoreError(number, "invalid_json") from None
        if not isinstance(row, dict):
            raise ScoreError(number, "not_an_object")
        if row.keys() != _KEYS:
            raise ScoreError(number, "wrong_keys")
        if type(row["id"]) is not str or not row["id"]:
            raise ScoreError(number, "invalid_id")
        if not _is_bit(row["expected"]):
            raise ScoreError(number, "invalid_expected")
        if any(row[k] is not None and not _is_bit(row[k]) for k in ("a", "b")):
            raise ScoreError(number, "invalid_answer")
        if row["id"] in seen:
            raise ScoreError(number, "duplicate_id")
        seen.add(row["id"])
        rows.append(row)
    return rows


def transition(expected: int, a: int | None, b: int | None) -> str:
    if a is None or b is None:
        return "unmatched"
    if a == expected:
        return "both_pass" if b == expected else "regressed"
    return "improved" if b == expected else "both_fail"


def score(rows: Iterable[dict[str, Any]]) -> dict[str, Any]:
    transitions: dict[str, str] = {}
    counts = dict.fromkeys(TRANSITIONS, 0)
    passes_a = passes_b = 0
    for row in rows:
        kind = transition(row["expected"], row["a"], row["b"])
        transitions[row["id"]] = kind
        counts[kind] += 1
        passes_a += row["a"] == row["expected"]
        passes_b += row["b"] == row["expected"]
    matched = len(transitions) - counts["unmatched"]
    delta: float | int | None = None
    if matched:
        delta = 100 * (counts["improved"] - counts["regressed"]) / matched
        delta = int(delta) if delta.is_integer() else delta
    return {
        "transitions": transitions,
        "counts": counts,
        "eligible": len(transitions),
        "passes_a": passes_a,
        "passes_b": passes_b,
        "matched": matched,
        "matched_delta_pp": delta,
    }


def main() -> int:
    try:
        text = sys.stdin.buffer.read().decode("utf-8")
        # Split on \n only: str.splitlines also breaks on U+2028, legal inside JSON.
        result = score(parse(text.split("\n")))
    except UnicodeDecodeError:
        print(json.dumps({"error": "invalid_utf8", "line": None}), file=sys.stderr)
        return 2
    except ScoreError as exc:
        print(json.dumps({"error": exc.code, "line": exc.line}), file=sys.stderr)
        return 2
    out = json.dumps(result, separators=(",", ":"), ensure_ascii=False)
    try:
        sys.stdout.buffer.write(out.encode("utf-8") + b"\n")
    except UnicodeEncodeError:  # lone surrogate escape in an id
        print(json.dumps({"error": "invalid_id", "line": None}), file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
