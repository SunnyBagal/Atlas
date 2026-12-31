# ATLAS Testing & QA Guide

## 1. End-to-End Browser Tests (`tests/e2e`)
Standalone Playwright + `@axe-core/playwright` workspace managed with `pnpm`.

### Configuration
- `ATLAS_BASE_URL`: target web UI base URL (default: `http://localhost:5183`).
- `ATLAS_TOKEN`: local access token (default: read from `.data/token` at repo root).

### Commands
```sh
cd tests/e2e
pnpm install
pnpm typecheck
pnpm test
```

### Spec Coverage
| Spec | Coverage |
|---|---|
| `specs/01-signin.spec.ts` | Public `/api/health`, 401 on unauthenticated `/api/home`, invalid token error, valid token sign-in, session persistence after reload. |
| `specs/02-forge.spec.ts` | FORGE lesson -> Code Lab failing attempt -> graded hint -> passing attempt -> persisted evidence after reload. |
| `specs/03-lens.spec.ts` | LENS invalid-row rejection, golden 5-row fixture import, draft -> lock contract, replay run, exact golden counts (`2/5`, `3/5`, `matched=4`, `matched_delta_pp=0`, `block`), regression filter (`c1`), Markdown report artifact. |
| `specs/04-cancel-approval.spec.ts` | Cooperative run cancellation (`POST /api/runs/{id}/cancel`), approval inbox hash-mismatch rejection (`409`), UI approval + reload persistence. |
| `specs/05-responsive-axe.spec.ts` | All 4 required viewports (`1440x900`, `1280x800`, `1024x768`, `390x844`) across `/`, `/forge`, `/lens`, `/approvals`, `/settings`: horizontal overflow check, axe-core WCAG 2.0/2.1 A/AA serious/critical violations = 0, keyboard Tab focus, zero uncaught page errors. |

## 2. Agent Behavior Eval Fixtures (`tests/evals`)
Checkable synthetic evaluation datasets for FORGE (`forge_cases.json`) and LENS (`lens_cases.json`), spanning `normal`, `ambiguous`, `missing_information`, `contradictory_evidence`, and `tool_failure`:
```sh
python3 tests/evals/check_evals.py
```

## 3. Blood Scorer Parity & Benchmarks (`experiments/blood/lens`, `benchmarks`)
```sh
# 2,572-case parity harness (golden, adversarial, shuffles, 2,500 seeded random files)
python3 experiments/blood/lens/parity_test.py

# Performance & compile-time benchmark suite (writes raw JSON to benchmarks/results/)
python3 benchmarks/bench_lens.py
```
