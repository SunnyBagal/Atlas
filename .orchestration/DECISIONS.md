# Decisions
| # | Decision | Why | Revisit when |
|---|---|---|---|
| D1 | Dev database is a project-local Homebrew PostgreSQL 17 cluster in `.data/pg`, port 5433; Compose is the portable alternative | Docker daemon is off, 16 GB RAM; PG17+pgvector 0.8.2 already installed; isolates us from other clusters | Remote access needed |
| D2 | Shared UI stays in `apps/web/src/ui`, no `packages/ui` or `packages/design-tokens` | One consumer; extra packages add build steps only | Second frontend appears |
| D3 | Web port is `ATLAS_WEB_PORT`, default 5173; this machine uses 5183 | 5173 is held by an unrelated project , which we must not stop | It frees up |
| D4 | Redis, DuckDB, HydraDB, Neon not included | Postgres jobs cover the need; no measured requirement | Measured need |
| D5 | Python 3.13 for the API and PyTorch | 3.15 is very new for ML wheels | Wheels verified on 3.15 |
| D6 | Code Lab isolation via `sandbox-exec` | Probe on this Mac blocked network and private reads; no Docker needed. Apple marks the tool deprecated | It is removed |
| D7 | Blood is installed project-locally in `.tools/` from the pinned release tarball after SHA-256 check; never via the install script | Owner asked for a working Blood scorer; pre-alpha software stays contained | Each pin bump |
| D8 | One scorer reference, `atlas/lens_scorer.py`, used by the app, CLI and Blood parity tests | Prevents two "reference" implementations drifting | - |
| D9 | Workers share one tree with strict directory ownership; only the orchestrator commits | Simpler than worktrees for disjoint directories | Overlapping work |
| D10 | Python stays the default LENS scorer; Blood is an opt-in experiment | Blood's CLI is 7-16x faster than the Python CLI, but the app scores rows already in memory, where in-process Python is about 11-220x faster than calling Blood | LENS regularly scores raw JSONL files of 50,000+ rows |
| D11 | LENS chat may explain a gate decision but never make one; the server states the stored result | Observed: a 3B local model advised shipping a candidate the contract blocks | - |
