# 0010: Backups without credentials

## Context
ATLAS needs single-command backup and restore that work safely while the app is running, without spreading live secrets or risking accidental overwrites of the live database.

## Decision
`scripts/backup.py` (also called by `scripts/db.sh backup`) takes a logical PostgreSQL custom dump (`pg_dump -Fc`) from a single `REPEATABLE READ READ ONLY` transaction snapshot (`pg_export_snapshot()`), copies stored files under `.data/artifacts` and agent stores (such as `.data/research`), writes `manifest.json` with exact table counts and SHA-256 hashes, verifies every file and dump read-back, and renames the folder into place atomically (`0700` dirs, `0600` files).

Backups intentionally exclude credentials and runtime files: `.data/token`, `.data/db-password`, `.env*`, key/certificate/secret filename patterns, raw `.data/pg/`, `.data/backups/`, `.data/restored/`, logs, locks, PID files, and symlinks.

`scripts/restore.py` (also called by `scripts/db.sh restore`) is strictly non-destructive: `--check` verifies without writing, and restore always creates a brand-new database and files folder (refusing `atlas`, system databases, existing targets, or newer/unknown Alembic revisions) before running pending migrations on the restored copy.

## What it costs
- Provider API keys and `.env` settings are not in backups and must be stored separately (for example, in a password manager).
- Switching ATLAS to a restored copy requires a manual stop-and-swap step rather than an in-place overwrite.
- Backups are CLI-only; there is no backup button or schedule in Settings.

## What was turned down
- **Backing up raw `.data/pg/` cluster files or `.env`:** turned down because copying live PostgreSQL files risks corruption and including credentials spreads live keys into backup archives.
- **In-place restore overwriting the live `atlas` database:** turned down to avoid irreversible data loss from a bad or partial restore.
- **Two separate backup implementations in `db.sh` and `backup.py`:** turned down; `scripts/db.sh` delegates directly to `scripts/backup.py` and `scripts/restore.py`.

## Where in the code
- `scripts/backup.py`
- `scripts/restore.py`
- `scripts/db.sh`
- `docs/BACKUP.md`
- `tests/ops/test_backup_restore.py`
