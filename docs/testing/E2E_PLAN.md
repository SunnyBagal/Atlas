# ATLAS Testing & QA Guide

## 1. End-to-End Browser Tests (`tests/e2e`)
Standalone Playwright + `@axe-core/playwright` workspace managed with `pnpm` (1 worker to respect shared 16 GB RAM). Every user step is driven through real UI controls using exact accessible names/roles from `apps/web/src/`; read-only `GET` requests (`apiGet`) are used only to assert persisted backend state.

### Configuration
- `ATLAS_BASE_URL`: target web UI base URL (default: `http://localhost:5183`).
- `ATLAS_TOKEN`: local access token (default: read from `.data/token` at repo root).
- `ATLAS_FIXTURE_MODE=1`: optional flag when dry-running the UI specs against `apps/web` in `VITE_FIXTURES=1` synthetic fixture mode (skips live-backend-only `apiGet` persistence assertions; `01-signin.spec.ts` always requires the live backend).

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
| `specs/01-signin.spec.ts` | Public `/api/health`, 401 on unauthenticated `/api/home`, invalid token alert in SignIn form, valid token sign-in via UI, session persistence across reload. |
| `specs/02-forge.spec.ts` | UI navigation to Forge -> Learn -> Open in Code Lab -> CodeMirror failing `Run` -> `Show hint` -> `Reveal the solution` modal -> passing `Submit` -> Evidence matrix after reload + read-only `/api/learn/evidence` check. |
| `specs/03-lens.spec.ts` | UI navigation to Lens -> Datasets `Import` (invalid row rejection + golden 5-row fixture import) -> Contracts `New` + `Save draft` + `Lock` -> Runs `Start run` + `Open comparison` -> golden counts (`2 of 5`, `3 of 5`, `0.0 pp` on `4 matched cases`, `Blocked`) -> `1 Regressed` filter asserts `c1` shown AND `c2`–`c5` absent -> `Show all cases` -> Reports `Write report` + live-DB reload persistence. |
| `specs/04-cancel-approval.spec.ts` | Assistant `Send` -> `Stop` -> `Show the trace` cancelled status; Forge Projects `Save as work` -> `Share` -> `Request approval` -> Approvals inbox `Approve` -> persists after reload. |
| `specs/05-responsive-axe.spec.ts` | Responsive layout, horizontal overflow, keyboard focus, uncaught errors, and `axe-core` WCAG 2.0/2.1 A/AA checks across all 9 agent workspaces and 6 shared pages (25 routes, empty and populated). |
| `specs/06-chain.spec.ts` | Cross-agent workflow spanning FORGE, VECTOR, and HELM with approvals. |

## 2. Agent Behavior Eval Fixtures (`tests/evals`)
Checkable synthetic evaluation datasets for all nine agents (93 cases total, each with good and bad example answers), spanning `normal`, `ambiguous`, `missing_information`, `contradictory_evidence`, and `tool_failure`:
```sh
python3 tests/evals/check_evals.py
```
See [`tests/evals/README.md`](../../tests/evals/README.md) for what pattern checks can and cannot judge.

## 3. Blood Scorer Parity & Benchmarks (`experiments/blood/lens`, `benchmarks`)
```sh
# 2,572-case parity harness (golden, adversarial, shuffles, 2,500 seeded random files)
python3 experiments/blood/lens/parity_test.py

# Performance & compile-time benchmark suite (writes raw JSON to benchmarks/results/)
python3 benchmarks/bench_lens.py
```
