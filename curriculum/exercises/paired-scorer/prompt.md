Write `compare(rows)`, which scores two systems on the same cases.

Each row is a dict:

```json
{"id": "c1", "expected": 1, "a": 1, "b": null}
```

`expected` is the correct label, 0 or 1. `a` and `b` are the answers of the two systems: 0, 1, or
`null` (`None` in Python) if the system gave no answer.

Return a dict with exactly these keys:

| Key | Value |
|---|---|
| `transitions` | dict from case id to its transition |
| `counts` | dict with all five transitions as keys, including those with count 0 |
| `eligible` | number of rows |
| `passes_a`, `passes_b` | rows where that system's answer equals `expected`, over all rows |
| `matched` | rows where both systems gave an answer |
| `matched_delta_pp` | 100 * (improved - regressed) / matched, or `None` if nothing is matched |

The transitions are `improved`, `regressed`, `both_pass`, `both_fail` and `unmatched`. A is the
baseline, so `improved` means that A failed and B passed.

Raise `ValueError` for a repeated id, and for any label that is not exactly the integer 0 or 1.
`True`, `1.0` and `"1"` are not valid labels. `None` is valid for `a` and `b` only.
