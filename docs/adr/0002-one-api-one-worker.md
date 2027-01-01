# 0002: One API and one worker

## Context
ATLAS runs interactive web requests alongside slower tasks: model calls, sandboxed code runs, PDF extraction, and LENS evaluation replays. All nine agents share one database and one machine.

## Decision
Build a modular monolith in one Python package (`atlas`): one FastAPI API process (`atlas.main:app`) and one background worker process (`atlas.worker`). The API enqueues jobs into `core.jobs` and `core.runs`; the worker claims one job at a time using PostgreSQL row locks (`FOR UPDATE SKIP LOCKED`), renews a 15-second lease every 0.35 seconds, and commits domain writes only while its lease is still valid.

## What it costs
- One worker runs jobs sequentially (polling every 0.35 seconds when idle), so a slow model call or sandbox run delays queued jobs behind it.
- Lease renewal adds periodic database writes during long runs.
- Runs require both the API and the worker to be running (`scripts/dev.py` starts both; `/api/health` degrades if the worker heartbeat is older than 15 seconds).

## What was turned down
- **Redis or a separate message broker:** PostgreSQL job leasing covers single-user workloads with no measured need for another service.
- **Running slow work inside HTTP request handlers:** reason not recorded beyond lease, cancellation, restart recovery, and SSE event replay in `.orchestration/ARCHITECTURE.md`.
- **Separate microservices per agent:** one Python package and database keep cross-agent transactions and local setup simple.

## Where in the code
- `apps/api/src/atlas/main.py`
- `apps/api/src/atlas/worker.py`
- `apps/api/src/atlas/core/jobs.py`
- `scripts/dev.py`
- `.orchestration/DECISIONS.md` (D4)
