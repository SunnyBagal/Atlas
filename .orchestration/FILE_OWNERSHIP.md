# File ownership (only the owner edits; ask the orchestrator t1b3 for changes elsewhere)
| Path | Owner |
|---|---|
| `Atlas_build/` | nobody, read-only |
| `.orchestration/*` (except `out/`), root files, `packages/contracts/`, `README.md`, `docs/adr/`, git commits | orchestrator |
| `apps/api/src/atlas/lens_scorer.py`, `apps/api/tests/test_lens_scorer.py` | orchestrator |
| `apps/api/` (rest), `infra/`, `scripts/` | atlas-backend (Codex, t1b4) |
| `apps/api/src/atlas/agents/vector/`, `migrations/versions/003_career.py`, `tests/test_vector*` | atlas-vector (T-201) |
| `apps/api/src/atlas/agents/helm/`, `migrations/versions/004_chief.py`, `tests/test_helm*` | atlas-helm (T-202) |
| `agents/signal/`, `migrations/versions/005_content.py`, `tests/test_signal*` | atlas-helm (T-301) |
| `agents/foundry/`, `migrations/versions/006_build.py`, `tests/test_foundry*` | Codex (T-302) |
| `agents/prism/` except the next row, `007_research.py`, `tests/test_prism*` | Codex (T-401) |
| `agents/prism/extract*.py`, `arxiv.py`, `citations.py` and their tests | orchestrator (after T-406) |
| `agents/radar/`, `008_intel.py`, `tests/test_radar*` | orchestrator (after T-402) |
| `features/intel/`, `api/intel.ts`, `fixtures/intel.ts` | atlas-radar-live (T-404) |
| `tests/acceptance_phase5/` | AGY (T-407) |
| `apps/web/src/styles/`, `src/ui/`, `app/shell.*`, `palette.tsx`, `features/home/`, `features/chief/` | atlas-design (T-701) |
| `features/research/`, `api/research.ts`, `fixtures/research.ts` | atlas-curriculum (T-403) |
| `core/assist.py`, `core/numbers.py`, `agents/vector/`, `agents/signal/`, `agents/foundry/` | orchestrator (after T-405) |
| `agents/loom/`, `009_architect.py`, `tests/test_loom*`, and `core/jobs.py`, `chat.py`, `settings.py`, `assist.py`, `records.py`, `worker.py`, `seed.py`, `agents/plugin.py` as named in T-501 | atlas-loom (T-501) |
| `features/architect/`, `api/architect.ts`, `fixtures/architect.ts` | atlas-loom-ui (T-502), also the shared app files |
| `scripts/backup.py`, `scripts/restore.py`, `docs/BACKUP.md`, `tests/ops/` | orchestrator (after T-601) |
| `apps/api/src/atlas/core/secrets.py`, `agents/plugin.py` | orchestrator |
| `apps/web/` except `features/build/`, `api/build.ts`, `fixtures/build.ts`, `test/build.test.tsx` (T-304, atlas-curriculum) | atlas-ui |
| `curriculum/` | atlas-curriculum |
| `tests/e2e/`, `tests/evals/`, `experiments/`, `benchmarks/`, `docs/testing/`, `docs/BLOOD_EXPERIMENT.md`, `.tools/` | atlas-qa (AGY, t1b5) |
| `.orchestration/out/<TASK>.md` and `.done` | the worker holding that task |
- 2026-12-31 19:13: Codex reached its usage limit (resets 20:08). Orchestrator temporarily owns `apps/api/` for H1-H3 and J1-J3; Codex must re-read before editing again.
- 2027-01-01: Codex no longer owns the rest of `apps/api/`; changes there go through the orchestrator. `005` and `006` stay uncommitted until their tables are real. Do not run `alembic upgrade head` on `atlas` before that.
