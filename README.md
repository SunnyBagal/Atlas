# ATLAS

A local-first personal AI workspace for one person. Nine specialist agents share one web app, one FastAPI API, one background worker, and one PostgreSQL database. Your data stays on this computer unless you choose otherwise.

**Status: in development.** All nine agents are **IMPLEMENTED** and **TESTED** against automated backend and web suites, and **VERIFIED** end-to-end on the local API with the `mock` provider. Answers of a small local model were read once and often need checking (see [docs/LIMITS.md](docs/LIMITS.md)).

| Agent | Purpose | Status |
|---|---|---|
| HELM | Goals, tasks, day plans, and weekly reviews | IMPLEMENTED, TESTED, VERIFIED (mocked model) |
| FORGE | PyTorch and LLM evaluation: 8 lessons, 16 exercises, sandboxed Code Lab, spaced review | IMPLEMENTED, TESTED, VERIFIED (mocked model) |
| PRISM | Papers: PDF extraction, reviews with quoted claims, comparison, locked experiment lab | IMPLEMENTED, TESTED, VERIFIED (mocked model; live arXiv untested) |
| VECTOR | Job matching, applications, tailored resumes, and built-in interview bank | IMPLEMENTED, TESTED, VERIFIED (mocked model) |
| SIGNAL | Voice profile, ideas, claim-checked drafts, manual export, and post analytics | IMPLEMENTED, TESTED, VERIFIED (mocked model) |
| FOUNDRY | Briefs, vertical slices, architecture, ADRs, read-only repo scan, releases | IMPLEMENTED, TESTED, VERIFIED (mocked model) |
| RADAR | Product decisions, alternatives, deduplicated feedback, memos, and trials | IMPLEMENTED, TESTED, VERIFIED (mocked model) |
| LENS | Compare two AI systems on paired cases under a locked release gate | IMPLEMENTED, TESTED, VERIFIED (Python default; Blood scorer EXPERIMENTAL) |
| LOOM | Agent versions, traces, approvals, promotion, and rollback | IMPLEMENTED, TESTED, VERIFIED (mocked model) |

## Design rules
- **Evidence, not claims.** A FORGE skill counts as independent only after passing hidden tests without hints or a revealed solution.
- **LENS decides in code.** The server computes counts and release decisions (`pass`, `block`, `inconclusive`); model text that disagrees is discarded.
- **Explicit approval before sharing.** One agent can read another agent's artifact only after you approve that exact item (one hop, hash-bound, 24-hour expiry).
- **Unknown stays null.** Missing costs, availability, impressions, and zero-denominator rates stay `null` rather than `0`.
- **Private material stays local.** Private memories and agent records are excluded from search, activity subjects, chat contexts, and shares.

See [docs/adr/README.md](docs/adr/README.md) for the recorded architecture decisions.

## Requirements
- macOS on Apple silicon (required for `/usr/bin/sandbox-exec` isolation)
- PostgreSQL 17 with `pgvector` (Homebrew, `/opt/homebrew/opt/postgresql@17/bin`)
- [uv](https://docs.astral.sh/uv/) (manages Python 3.13 for `apps/api`)
- Node.js and `pnpm`
- [Ollama](https://ollama.com) (optional, for local model replies)

## Start, first use, and stop

### Start
```sh
scripts/dev.sh
```
Settings are optional; copy `.env.example` to `.env` only to override defaults (`ATLAS_API_PORT=8000`, `ATLAS_WEB_PORT=5173`, `OLLAMA_BASE_URL=http://127.0.0.1:11434`). Values already set in your shell environment take precedence over `.env`.

On startup, `scripts/dev.sh` installs dependencies if needed, starts the project-local PostgreSQL 17 cluster in `.data/pg` on `127.0.0.1:5433`, runs `alembic upgrade head` and `python -m atlas.seed`, and starts the API, background worker, and Vite dev server.

### First use
`scripts/dev.sh` prints a one-click sign-in address (`http://localhost:5173/?token=...`, using `.data/token`). Opening it exchanges the local access token for an `HttpOnly`, `SameSite=Strict` session cookie (7-day expiry).

- Without Ollama running, chat uses the labelled `mock` provider. Start Ollama locally (or configure and enable a hosted provider in Settings) to use a real model.
- Seeding loads the 8 FORGE lessons, 16 exercises, and a synthetic 5-case LENS tutorial dataset. Sample data is tagged `is_demo` and excluded from personal metrics. To clear sample data across agents and reseed the tutorial without deleting your own records:
  ```sh
  scripts/reset-demo.sh
  ```

### Stop
Press `Ctrl+C` (or send `SIGTERM`) in the `scripts/dev.sh` terminal. It stops Vite, the API, and the worker, and stops PostgreSQL if that run started it.

To control the local PostgreSQL cluster directly:
```sh
scripts/db.sh start
scripts/db.sh status
scripts/db.sh stop
```

### Docker Compose alternative
`infra/compose.yaml` runs PostgreSQL 17 (`pgvector`), API, worker, and web in Docker (`POSTGRES_PASSWORD` must be set to an alphanumeric value):
```sh
POSTGRES_PASSWORD=examplepassword docker compose -f infra/compose.yaml up --build
```
Because Linux containers do not have macOS `/usr/bin/sandbox-exec`, ATLAS refuses to run unsandboxed tasks there: FORGE Code Lab marks runs `unverified`, PRISM refuses PDF extraction and sandbox experiments, and LENS falls back to Python if Blood is enabled.

## Backup and restore
One command creates a consistent, verified backup (`db.dump`, `.data/artifacts`, stored agent files, and `manifest.json`), and one command verifies or restores it into a new database and folder. Backups exclude credentials (`.data/token`, `.data/db-password`, `.env*`, and key/secret files).

```sh
# Create a backup in .data/backups/atlas-backup-YYYYMMDD-HHMMSSZ/ (or pass --to DIR)
scripts/backup.py

# Verify a backup without modifying PostgreSQL or disk
scripts/restore.py <backup-folder> --check

# Restore into a brand-new database and .data/restored/<name> folder
# (--into is optional; if omitted, restore.py creates atlas_restore_YYYYMMDD_HHMMSS)
scripts/restore.py <backup-folder> --into atlas_restored
```

`scripts/db.sh backup [DIR]` and `scripts/db.sh restore <backup> [--into NAME] [--check]` call the same scripts. `restore.py` never drops or overwrites `atlas` or any existing database. See [docs/BACKUP.md](docs/BACKUP.md) for switching to a restored copy and handling legacy `.dump` files.

## Where data lies
By default, runtime data lives under `.data/` (overridable with `ATLAS_DATA`):

- `.data/pg/` — project-local PostgreSQL 17 cluster (`127.0.0.1:5433`)
- `.data/artifacts/` — content-addressed artifacts stored by SHA-256
- `.data/research/` — PRISM uploaded PDF files stored by SHA-256
- `.data/backups/` and `.data/restored/` — backup archives and restored file copies
- `.data/token` and `.data/db-password` — generated local credentials (`0600`, excluded from backups)
- `.data/postgres.log` and `.data/arxiv.lock` — database log and arXiv rate-limit lock

## What leaves this computer and when
By default, **none of your data leaves this computer**. The API, web UI, PostgreSQL, and Ollama bind to `127.0.0.1`, and Ollama `:cloud` / `-cloud` model tags are blocked (`apps/api/src/atlas/core/chat.py`).

Installing is the exception: the first start downloads software packages. Nothing of yours is sent with that.

Your data leaves this computer only when you explicitly turn on one of two features:
1. **Hosted model providers (`openai_compatible` or `anthropic`):** off until you set `OPENAI_API_KEY` (with optional HTTPS `OPENAI_BASE_URL`) or `ANTHROPIC_API_KEY` in the server environment **and** enable that provider in Settings (changing the destination URL invalidates prior consent). When a run uses a profile pointing at that provider, messages, page context, and tool results for that run are sent to that endpoint.
2. **PRISM arXiv search (`export.arxiv.org`):** off by default until enabled in PRISM Sources. When enabled and you run a search, only the search query leaves this computer.

## Tests
Always run backend tests against a dedicated `atlas_test*` database, never against `atlas`.

```sh
# 1. Backend tests (requires local PostgreSQL running via scripts/db.sh start)
cd apps/api
ATLAS_DB=atlas_test .venv/bin/alembic upgrade head
ATLAS_DB=atlas_test ATLAS_TEST_DB=atlas_test OLLAMA_BASE_URL=http://127.0.0.1:9 .venv/bin/pytest

# 2. Frontend unit and accessibility tests (offline)
pnpm --dir apps/web test

# 3. Synthetic behavior evaluation fixtures (93 cases across all 9 agents)
python3 tests/evals/check_evals.py

# 4. Backup and restore tests (creates temporary databases, never modifies atlas)
apps/api/.venv/bin/pytest tests/ops/test_backup_restore.py
```

End-to-end Playwright browser tests live in `tests/e2e/` (see [docs/testing/E2E_PLAN.md](docs/testing/E2E_PLAN.md)).

## Layout
- `apps/api` — FastAPI API, background worker, Alembic migrations, and backend tests
- `apps/web` — React + TypeScript + Vite interface and Vitest tests
- `curriculum` — FORGE lessons (8) and exercises (16)
- `docs` — [BACKUP.md](docs/BACKUP.md), [BLOOD_EXPERIMENT.md](docs/BLOOD_EXPERIMENT.md), [LIMITS.md](docs/LIMITS.md), [adr/](docs/adr/README.md), and [testing/E2E_PLAN.md](docs/testing/E2E_PLAN.md)
- `experiments/blood` — optional LENS scorer in Blood (`v0.0.28`), checked against Python
- `infra` — Docker Compose and container definitions
- `packages/contracts` — exported OpenAPI specification (`openapi.json`)
- `scripts` — dev launcher, PostgreSQL helper, backup/restore, demo reset, eval runner
- `tests/e2e`, `tests/evals`, `tests/ops` — Playwright E2E, synthetic eval fixtures ([tests/evals/README.md](tests/evals/README.md)), and backup/restore tests
- `.orchestration` — architecture notes, API contracts, decisions, and task logs

## Known limits
See [docs/LIMITS.md](docs/LIMITS.md) for the full list. Key points:
- Answers of a small local model (`llama3.1:8b`) need checking, larger models are not measured; hosted providers and live arXiv search are untested against the real external services.
- Old conversations are hidden by `retention_days`, not deleted from PostgreSQL or backups.
- Backups are CLI-only and have no screen or schedule in Settings.
- The macOS `sandbox-exec` isolation is for your own code and PDFs; it is not proven safe against a determined attacker and does not exist on Linux or in Docker.
- Evaluation pattern checks catch clear missing decisions, forbidden claims, and leaks, but cannot judge unfamiliar valid paraphrases or overall writing quality.
