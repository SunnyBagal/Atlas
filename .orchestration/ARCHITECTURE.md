# ATLAS architecture (v1, 2026-12-31)
Modular monolith: one web UI, one API, one worker (same Python package), one PostgreSQL.

    browser ──same-origin /api──> Vite proxy (dev) / API static mount (prod) ──> FastAPI ──> PostgreSQL 17 + pgvector
                                                                 worker (leased jobs) ──> model providers / code sandbox / scorer

## Layout
- `apps/web` React+TS+Vite. Shared components in `src/ui`, tokens in `src/styles/tokens.css`, features in `src/features/<agent>`.
- `apps/api` uv project, package `src/atlas`: `core/` (db, auth, jobs, runs, providers, memory, approvals, handoffs), `agents/<name>/` (manifest, router, service, models), `worker.py`, `lens_scorer.py`. Alembic in `apps/api/migrations`.
- `Atlas_build/` ORIGINAL SPEC, READ-ONLY. Runtime prompts are loaded from `Atlas_build/runtime/*.md` into `core.prompt_versions` (hash-versioned) at seed time.
- `curriculum/` FORGE lessons and exercises as files, imported by seed. `packages/contracts/openapi.json` exported from FastAPI; TS types generated from it.
- `experiments/blood/`, `benchmarks/`, `tests/e2e`, `tests/evals`, `infra/`, `scripts/`, `docs/`.

## Runtime
- Every agent invocation is a `core.runs` row executed by the worker from a Postgres job (FOR UPDATE SKIP LOCKED, lease, bounded retry, idempotency key). Steps append to `core.run_events` (monotonic seq). SSE replays from `Last-Event-ID`, then follows.
- Cancellation is cooperative: flag on the run, checked between steps and used to abort provider calls and kill sandbox process groups.
- Provider interface: `complete(messages, schema?, tools?, budget) -> stream`. Adapters: `mock` (deterministic, always labelled), `ollama`, `openai_compatible`, `anthropic`. Hosted adapters are off until a key is in the environment AND the owner enables that destination in settings.
- Model profiles (fast, balanced, reasoning, local, embedding, judge) map to provider+model in DB; nothing hardcoded. First seed picks from models actually installed in Ollama, otherwise `mock`.
- Models never write SQL. Tools are typed service functions with a manifest allowlist per agent. External effects need a `core.approvals` row bound to a payload hash.
- Handoffs: one hop, explicit scope of artifact IDs, approval by owner, receiver reads only what is in scope.

## Memory
| Category | Store | Written | Expires |
|---|---|---|---|
| working | run context, in memory | per run | end of run |
| session | core.messages | each turn | retention setting |
| episodic | core.memories kind=episodic | run summary | 180 days unless pinned |
| semantic | kind=semantic + pgvector chunks | owner confirms | never, `last_reviewed_at` |
| procedural | kind=procedural, prompt_versions | owner | versioned |
| preference | core.preferences / kind=preference | owner confirms only | never |
| project | kind=project, project_id | owner or approved handoff | with project |
Retrieval filters on workspace, `allowed_agent_ids`, sensitivity and validity BEFORE similarity. Missing scope = no access. Contradictions create a proposal, never an overwrite.

## Security
Binds to 127.0.0.1. One local access token (`.data/token`, 0600) exchanged for an HttpOnly SameSite=Strict cookie; writes also need `X-CSRF-Token`; Host allowlist against DNS rebinding. Code Lab runs under macOS `sandbox-exec` (deny network, deny reads outside runtime+workdir, rlimits, timeout, process-group kill); on Linux/Compose, if no sandbox is available the lab reports "not configured" rather than running unsandboxed.
