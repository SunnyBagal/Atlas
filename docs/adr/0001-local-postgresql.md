# 0001: Local PostgreSQL 17 cluster

## Context
ATLAS is a single-user local workspace running on a 16 GB macOS laptop where the Docker daemon is off by default. It needs relational storage, transactions, row locks for background jobs, and vector support (`pgvector`).

## Decision
Run a project-local Homebrew PostgreSQL 17 cluster in `.data/pg` on `127.0.0.1:5433` with `scram-sha-256` authentication and the `vector` extension. Keep Docker Compose (`infra/compose.yaml`) as a portable alternative using `pgvector/pgvector:pg17`.

## What it costs
- Requires Homebrew PostgreSQL 17 with `pgvector` installed on macOS for local runs.
- Bound to `127.0.0.1` only; remote database access requires reconfiguration.
- Two startup paths (`scripts/db.sh` and `infra/compose.yaml`) must stay aligned with Alembic migrations.

## What was turned down
- **Docker as the only local database:** Docker daemon is off and adds memory overhead on a 16 GB machine.
- **Shared system PostgreSQL cluster:** a project-local cluster in `.data/pg` on port 5433 isolates ATLAS from other databases.
- **Separate stores (Redis, DuckDB, HydraDB, Neon):** PostgreSQL covers jobs and queries without a measured need for extra databases.

## Where in the code
- `scripts/db.sh`
- `apps/api/src/atlas/core/db.py`
- `infra/compose.yaml`
- `.orchestration/DECISIONS.md` (D1, D4)
