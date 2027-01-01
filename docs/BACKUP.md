# Backing Up and Restoring ATLAS

ATLAS provides one command to create a consistent, verified backup and one command to verify or restore it into a fresh database and files folder.

## Quick start

### Create a backup

```sh
scripts/backup.py
```

(`scripts/db.sh backup [FOLDER]` calls `scripts/backup.py` directly, so there is only one backup path.)

By default, backups are written into `.data/backups/atlas-backup-YYYYMMDD-HHMMSSZ/`. To write to another location (for example, an encrypted external drive):

```sh
scripts/backup.py --to /path/to/backup-folder
```

Backup works safely while ATLAS is running: it opens a single PostgreSQL `REPEATABLE READ READ ONLY` transaction (`pg_export_snapshot()`), passes that snapshot to `pg_dump --format=custom`, and records per-table row counts and the Alembic revision from the exact same snapshot.

Every backup is written to a temporary hidden folder first, verified by reading the dump and every file back (both `pg_restore --list`, full decompression read-back, and SHA-256 verification), and renamed into place only when complete. `scripts/backup.py` never deletes old backups or source files.

### Verify a backup without changing anything

```sh
scripts/restore.py /path/to/atlas-backup-YYYYMMDD-HHMMSSZ --check
```

`--check` validates `manifest.json`, confirms no manifest path escapes the backup folder, verifies the size and SHA-256 of `db.dump` and every backed-up file, reads the dump back through `pg_restore`, and checks schema compatibility against the installed ATLAS code. It makes no changes to PostgreSQL or disk.

### Restore into a new database and folder

```sh
scripts/restore.py /path/to/atlas-backup-YYYYMMDD-HHMMSSZ --into atlas_restored
```

(`scripts/db.sh restore BACKUP [--into NAME] [--check]` calls `scripts/restore.py` directly and never replaces the live `atlas` database.)

Restore is strictly non-destructive:
- It always creates a **new** PostgreSQL database (`--into NAME`, or `atlas_restore_YYYYMMDD_HHMMSS` if omitted) and a **new** files folder (`.data/restored/<NAME>`, or `--into-dir DIR`).
- It **never** drops, empties, or overwrites an existing database or folder, and refuses if the target already exists or targets `atlas` / system databases.
- It refuses backups from a newer or unknown Alembic schema revision, as well as any damaged, incomplete, edited, or path-escaping backup.
- It verifies exact per-table row counts and every copied file's SHA-256 against `manifest.json` before running any pending Alembic migrations on the restored database copy.

### Restoring older plain `.dump` files

Older database-only `.dump` files (such as earlier backups in `.data/backups/*.dump`) remain readable:

```sh
scripts/restore.py /path/to/old-backup.dump --check
scripts/restore.py /path/to/old-backup.dump --into atlas_restored
```

`restore.py` checks dump readability and schema compatibility, restores into a **new** database (never modifying `atlas`), runs any pending Alembic migrations on that new database, and reports clearly that the legacy `.dump` backup has **no files and no manifest**.

## What is included

Each backup folder (mode `0700`; every file mode `0600`) contains:

- `db.dump` — Custom-format PostgreSQL dump (`pg_dump -Fc`) of every schema and table in the ATLAS database.
- `files/artifacts/...` — All files stored under `.data/artifacts`.
- `files/<store>/...` — Stored agent files under `.data/` (such as PRISM's stored PDFs/papers under `papers/`, `pdfs/`, `prism/`, or `research/`).
- `manifest.json` — Backup format version (`1`), UTC timestamp, database name, Alembic revision, exact per-table row counts from the dump snapshot, and the size and SHA-256 of `db.dump` and every backed-up file.

## What is NOT included

Backups intentionally exclude credentials, secrets, and transient runtime files so backups do not spread live keys:

- **Access token** (`.data/token`)
- **Database password** (`.data/db-password`)
- **Environment files** (`.env`, `.env.*`, `.envrc`)
- **Keys, certificates, and credential files** (`*.key`, `*.pem`, `*.crt`, `*.p12`, `id_rsa*`, `id_ed25519*`, `*secret*`, `*password*`, `*token*`, `*cred*`)
- **Raw PostgreSQL cluster files** (`.data/pg/` — the database is captured logically via `pg_dump` instead)
- **Existing backups and restored copies** (`.data/backups/`, `.data/restored/`)
- **Logs, locks, PID, temporary files, and symlinks** (`postgres.log`, `*.log`, `*.lock`, `*.pid`, `*.tmp`)

Because credentials are not in the backup, keep `.env` or any external provider keys in your password manager separately. When starting ATLAS on a fresh machine, `scripts/db.sh start` and `python -m atlas.seed` generate a fresh `db-password` and access `token` automatically.

## Switching ATLAS to a restored copy

`scripts/restore.py` leaves your live `atlas` database and `.data/` folders untouched. Once you have inspected the restored copy:

1. Stop the running ATLAS API and worker.
2. Move your previous `.data/artifacts` (and any PRISM file folders) aside as a safety copy, then copy or move the restored folders from `.data/restored/<NAME>/` into `.data/`.
3. Start ATLAS against the restored database to verify everything in the UI:
   ```sh
   ATLAS_DB=<NAME> scripts/dev.sh
   ```
   (Or, once verified, rename the databases in PostgreSQL with `ALTER DATABASE` while ATLAS is stopped.)
4. Check `GET /api/health` and confirm your records before removing the old copy.

## Options and environment variables

- `ATLAS_DB` (or `--db NAME`): source database for `backup.py` (default: `atlas`).
- `ATLAS_DATA` (or `--data DIR`): ATLAS data folder (default: `.data`).
- `ATLAS_PG_BIN`: PostgreSQL 17 binaries directory (default: `/opt/homebrew/opt/postgresql@17/bin`).
- `PGHOST`, `PGPORT`, `PGUSER`: connection parameters (defaults: `127.0.0.1`, `5433`, `atlas`). Passwords are read from `db-password` and passed only via environment variables, never on a command line.
