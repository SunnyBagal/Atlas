# Handoff T-402: RADAR backend (from atlas-helm)

**State: finished and reported, not committed.** `out/T-402.md` is the full report and `out/T-402.done` exists. No review by t1b3 of the finished API has arrived yet. Only the orchestrator commits.

## Read first
`tasks/COMMON.md`, `tasks/T-401.md` (brief for T-401 and T-402), `API_CONTRACTS.md` "RADAR `/intel`" and "v4.1 amendments: RADAR" (v4.1 decides), `out/T-402-contract.md`, `out/T-404-contract.md` (UI), `out/T-402.md`.

T-402 owns `apps/api/src/atlas/agents/radar/`, `apps/api/migrations/versions/008_intel.py`, `apps/api/tests/test_radar*` and `apps/api/tests/estimate_cases.json`.

## Done and checked
Run from `apps/api`, with:
```
export ATLAS_DB=atlas_test_radar ATLAS_TEST_DB=atlas_test_radar OLLAMA_BASE_URL=http://127.0.0.1:9 ATLAS_DATA=/Users/sunny/atlas/.data
```
| Command | Last result |
|---|---|
| `uv run pytest -q tests/test_radar_rules.py` | 199 passed, 2.6 s, no database |
| `uv run pytest -q tests/test_radar.py` | 50 passed, 23.5 s; `test_mvp` is the whole flow |
| `uv run alembic downgrade 006`, then `upgrade head` | passed with 007 including its triggers |
| ruff check, ruff format --check, mypy on `radar/` and `test_radar*.py` | clean |
| All other suites and `tests/acceptance_phase4` | 691 + 970 passed, run BEFORE the last change of 007 |
| `uv run python ../../.orchestration/out/T-402-breaks.py rules` and `... api` | 9 + 5 deliberate breaks, all caught. At handoff only `rules` was run again from this saved copy |
| `from atlas.main import app` | imports, `PLUGIN.active` is True |

## Half done
Nothing. Every file is complete.

## Not started, not tested
- Suggestions with a real model (only mock and a replaced `atlas.core.assist.complete`).
- A chat run with the contexts `product_decision` and `memo` or the two read tools; only their data is tested.
- The pages in `apps/web` against this API. Field names and paths were compared, types were not.
- The commands `python -m atlas.agents.radar.demo` and `--clear`; only the functions behind them are tested.
- The other suites on the final 007.
- Not in this wave: OpenAlex, Crossref, embeddings, page fetching, weekly briefings.

## Open findings
No known bug. Limits to know:
- Name detection (`people.py`) can miss names; the preview says so in `note`.
- Absence words and the demand check (`rules.py`) are English only.
- A failed check that contradicts every column is in no matrix column, only in `GET /intel/snapshots` (follows from point 11).
- No route deletes a decision; the contract has none.
- `downgrade()` in 008 uses `drop schema intel cascade` without `if exists`.

## Decisions made
- Every write locks the decision first, through `store.own` or `store.owned`.
- Snapshot hash covers every field, the day too: the same page on a later day is a new check.
- Changes compare the newest good page of a scope with the newest of an earlier day. Their IDs are uuid5, so the owner's mark survives a recalculation (`alternatives.refresh_changes`).
- Equal words never join two people. Origins join by address, or by equal text that names the same post (`origins.assign`).
- A memo stores one hash for each part it rests on (`memos.basis_now`), so `stale_reasons` can name the part. Growing old alone does not make it stale.
- Private items: never to a model, chat, export or share, only counts. Their titles are not copied into the memo.
- Artifact titles and handoff intents are generic ("Decision memo N"), because activity shows them. `store.log` writes no text of the decision.
- The word "one" does not count as a figure in model proposals (`suggest.invented`). In trials figures are not checked, because thresholds are proposals.

## Traps
- Tests share one database: never run two database suites at once. Rule tests can run beside them.
- A database stamped 008 on the old empty stub: downgrade fails on the missing schema. `alembic stamp 007`, then downgrade.
- A copy of `src` for break tests needs the real folder depth, because `core/db.py` finds the repository root with `parents[5]`. `T-402-breaks.py` does this. An `error` is not a caught break; only `failed` is.
- `T-402-breaks.py` replaces exact lines. It stops with an assertion when such a line was changed or reformatted.
- Mock text must pass the same checks as model text.
- In `models.py` every class starts with `Intel`, so that openapi gets no `__`.

## Database and programs
- Only `atlas_test_radar` was used for T-402: at `008 (head)`, migrated after 007 got its triggers. It holds only test data. `atlas_test_signal` is from my earlier SIGNAL tasks; its state was not checked now.
- None of my programs is running. A `uvicorn atlas.main:app` (PID 10776) and an `atlas.worker` (PID 10777) are running; I did not start them and left them alone.
- `pyproject.toml`, `uv.lock`, `007_research.py`, `agents/prism/`, `agents/loom/` and `test_loom_rules.py` also show as changed; they are not from T-402.

## Exact next step
Wait for t1b3's review of T-402 and fix what it finds, as a rule and with a test. If 007 changed again, first run downgrade 006, upgrade head and `tests/test_radar.py`. Nothing else is open.
