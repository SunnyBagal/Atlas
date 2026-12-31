Write `outcome_report(cases, records)`.

`cases` is the dataset, one dict per case with unique ids:

```json
{"id": "c1", "excluded": false}
```

`records` holds what happened, at most one dict per case:

```json
{"id": "c1", "status": "ok", "passed": true}
```

`status` is `"ok"`, `"error"` or `"timeout"`. `passed` is `true`, `false` or `null`.

Return a dict with exactly these keys:

| Key | Meaning |
|---|---|
| `eligible` | cases that are not excluded |
| `excluded` | cases that are excluded |
| `attempted` | eligible cases that have a record |
| `valid` | eligible cases with status `ok` |
| `failed` | eligible cases with status `error` |
| `timeout` | eligible cases with status `timeout` |
| `missing` | eligible cases without a record |
| `passes` | valid cases where `passed` is `true` |
| `pass_rate` | passes / eligible, or `None` if there are no eligible cases |
| `conditional_pass_rate` | passes / valid, or `None` if there are no valid cases |

Rules:

- A record for an excluded case is ignored, apart from the validity checks below.
- Only a valid case can pass, whatever `passed` says. A valid case whose `passed` is `null` counts as
  valid and not as a pass.
- Raise `ValueError` if a record has an id that is not in `cases`, if two records share an id, or
  if a status is not one of the three.
