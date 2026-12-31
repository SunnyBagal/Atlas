# ATLAS Agent Behavior Evals

Synthetic, checkable behavioral and contract evaluation cases for:
- **FORGE** (`forge_cases.json`, 10 cases)
- **LENS** (`lens_cases.json`, 10 cases)
- **VECTOR** (`vector_cases.json`, 12 cases — Phase 3, contract v2, v2.1 & v2.2)
- **HELM** (`helm_cases.json`, 11 cases — Phase 3, contract v2, v2.1 & v2.2)

## Coverage
Every agent fixture set contains labelled synthetic cases (`is_synthetic: true`) spanning all five required behavior classes (`normal`, `ambiguous`, `missing_information`, `contradictory_evidence`, `tool_failure`).

- **VECTOR** covers: expired job, duplicate & similar listing detection, missing eligibility / unchecked availability (`investigate` cap), absent confirmed evidence (`claimed` vs `evidenced` + `stretch` closing step), ambiguous role level / low confidence (`< 60 -> investigate`), inaccurate resume draft claim (`422 claim_not_confirmed`), prompt injection inside a job ad, negated eligibility (`"we cannot hire in India"`), disjunctive requirement (`"A and B, or equivalent"`), rejected approval (`403` + privacy omission on share), no current data (`null` rates when denominator is `0`), and application state/undo/built-in interview bank rules.
- **HELM** covers: overbooked 4 h day (`<= 3` outcomes, `scheduled_minutes` excludes commitments/buffer), conflicting deadlines & overlapping commitments, completed/dropped/blocked/dependency-blocked exclusion + cycle `409` + split rewiring, stale career update isolation & `409 plan_stale`, private commitments/tasks withheld from chat/tools/artifacts/handoffs, repeated capture/source/handoff/review deduplication, locked block preserved with v2.2 diff + discard, daylight saving time (`America/New_York` spring-forward & fall-back + local-date `commitments_met`), unknown capacity rough plan + 60 m assumption, ambiguous capture dates & non-Monday `422`, and pause-project / decision immutability / superseded-plan `409 invalid_state`.

## Running
```sh
python3 tests/evals/check_evals.py
```
`score_response(case, response_text)` in `check_evals.py` grades text responses against `expectations.checks`, and Phase 3 cases also carry `expectations.contract` for direct deterministic verification against the live API on `atlas_qa`.
