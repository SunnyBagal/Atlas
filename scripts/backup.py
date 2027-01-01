#!/usr/bin/env python3
"""Create a consistent, verified backup of ATLAS data with one command.

Usage:
    scripts/backup.py [--to FOLDER] [--db NAME] [--data DIR]

Saves:
  - Custom-format PostgreSQL dump (db.dump) taken from a single repeatable-read
    snapshot while ATLAS may be running and writing.
  - Stored files under .data/artifacts and agent file stores (such as PRISM's
    stored PDFs/papers), excluding secrets, passwords, tokens, logs, locks,
    raw PGDATA (pg/), and backups/.
  - manifest.json with format_version, timestamp, alembic_revision, exact per-table
    row counts from the same snapshot, and size + sha256 for every backed-up file.

Written atomically into a temporary directory (0700 dirs, 0600 files), verified by
reading the dump and every file back, then renamed into place. Deletes nothing.
"""

from __future__ import annotations

import argparse
import ast
import hashlib
import json
import os
import re
import secrets as py_secrets
import shutil
import stat
import subprocess
import sys
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

FORMAT_VERSION = 1
REPO_ROOT = Path(__file__).resolve().parent.parent
PG_BIN_DEFAULT = Path("/opt/homebrew/opt/postgresql@17/bin")
DB_NAME_RE = re.compile(r"^[a-zA-Z_][a-zA-Z0-9_]{0,62}$")

# Top-level directories under .data that are NEVER backed up as plain files.
EXCLUDED_TOP_DIRS = frozenset({"pg", "backups", "restored", "tmp", "cache", "wip", "web-live"})

# Always-included data store directories (even when empty, listed in manifest).
KNOWN_STORE_DIRS = ("artifacts", "papers", "pdfs", "prism", "research")

# Filenames / patterns never included in backups (credentials, keys, runtime state).
EXCLUDED_EXACT_NAMES = frozenset(
    {
        "token",
        "db-password",
        "postgres.log",
        ".env",
        "authorized_keys",
        "known_hosts",
        ".netrc",
        ".npmrc",
        ".pypirc",
        ".git-credentials",
    }
)
EXCLUDED_SUFFIXES = (
    ".log",
    ".lock",
    ".pid",
    ".tmp",
    ".key",
    ".pem",
    ".p12",
    ".pfx",
    ".crt",
    ".cer",
    ".der",
    ".p8",
    ".jks",
    ".kdbx",
    ".gpg",
)
EXCLUDED_SECRET_RE = re.compile(
    r"(^|[._-])(env|envrc|key|keys|secret|secrets|password|passwd|token|tokens|cred|creds|credential|credentials|id_rsa|id_ed25519|id_ecdsa|id_dsa)([._-]|$)",
    re.IGNORECASE,
)

EXCLUDED_SUMMARY = [
    "token",
    "db-password",
    ".env*",
    "keys, certificates, and credential files",
    "pg/ (backed up via pg_dump instead)",
    "backups/",
    "restored/",
    "web-live/",
    "wip/ (working copies of code)",
    "*.log, *.lock, *.pid, *.tmp",
]

ROW_COUNT_SQL = (
    "SELECT table_schema || '.' || table_name || '|' || "
    "(xpath('/row/cnt/text()', "
    "query_to_xml(format('SELECT count(*) AS cnt FROM %I.%I', table_schema, table_name), false, true, '')"
    "))[1]::text::bigint "
    "FROM information_schema.tables "
    "WHERE table_type = 'BASE TABLE' "
    "AND table_schema NOT IN ('pg_catalog', 'information_schema') "
    "ORDER BY table_schema, table_name;"
)

ALEMBIC_REV_SQL = (
    "SELECT CASE WHEN to_regclass('public.alembic_version') IS NULL "
    "THEN '' ELSE COALESCE((SELECT version_num FROM public.alembic_version LIMIT 1), '') END;"
)


class BackupError(RuntimeError):
    """Raised with a plain, owner-readable reason on backup or validation failure."""


def validate_db_name(name: str) -> str:
    if not DB_NAME_RE.fullmatch(name):
        raise BackupError(
            f"Invalid database name {name!r}. Use letters, digits, and underscores only."
        )
    return name


def pg_tool(name: str, pg_bin: Path | None = None) -> str:
    base = pg_bin or Path(os.environ.get("ATLAS_PG_BIN", str(PG_BIN_DEFAULT)))
    candidate = base / name
    if candidate.is_file() and os.access(candidate, os.X_OK):
        return str(candidate)
    found = shutil.which(name)
    if found:
        return found
    raise BackupError(
        f"PostgreSQL tool {name!r} not found in {base} or PATH. "
        "Install PostgreSQL 17 or set ATLAS_PG_BIN."
    )


def load_pg_env(data_dir: Path, password_file: Path | None = None) -> dict[str, str]:
    """Build subprocess env with PGPASSWORD from file (never on a command line)."""
    pw_path = password_file
    if pw_path is None:
        candidate = data_dir / "db-password"
        if candidate.is_file():
            pw_path = candidate
        else:
            fallback = REPO_ROOT / ".data" / "db-password"
            if fallback.is_file():
                pw_path = fallback
    password = os.environ.get("PGPASSWORD")
    if password is None:
        if pw_path is None or not pw_path.is_file():
            raise BackupError(
                f"Database password file not found at {data_dir / 'db-password'} "
                f"or {REPO_ROOT / '.data' / 'db-password'}."
            )
        password = pw_path.read_text(encoding="utf-8").strip()
    if not password:
        raise BackupError("Database password is empty.")

    env = {
        "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
        "HOME": os.environ.get("HOME", str(Path.home())),
        "LC_ALL": "C",
        "PGHOST": os.environ.get("PGHOST", "127.0.0.1"),
        "PGPORT": os.environ.get("PGPORT", "5433"),
        "PGUSER": os.environ.get("PGUSER", "atlas"),
        "PGPASSWORD": password,
    }
    return env


def is_excluded_name(name: str) -> bool:
    low = name.casefold()
    if low in EXCLUDED_EXACT_NAMES:
        return True
    if low.startswith(".env"):
        return True
    if low.endswith(EXCLUDED_SUFFIXES):
        return True
    if low.startswith("."):
        return True
    return bool(EXCLUDED_SECRET_RE.search(low))


def safe_rel_path(rel: str) -> Path:
    """Validate a POSIX-style relative path has no traversal, NULs, or absolute root."""
    if not rel or "\x00" in rel or "\\" in rel:
        raise BackupError(f"Unsafe path in manifest: {rel!r}")
    p = Path(rel)
    if p.is_absolute():
        raise BackupError(f"Absolute path not allowed in manifest: {rel!r}")
    parts = p.parts
    if not parts or any(part in ("", ".", "..") for part in parts):
        raise BackupError(f"Path traversal not allowed in manifest: {rel!r}")
    return p


def resolve_confined(root: Path, rel: str) -> Path:
    """Resolve `rel` strictly inside `root`, rejecting symlinks along every segment."""
    rel_path = safe_rel_path(rel)
    root_real = root.resolve()
    cur = root_real
    for part in rel_path.parts:
        cur = cur / part
        if cur.is_symlink():
            raise BackupError(f"Symlink not allowed inside backup: {rel!r}")
    resolved = cur.resolve()
    if not resolved.is_relative_to(root_real) or resolved == root_real:
        raise BackupError(f"Path escapes backup folder: {rel!r}")
    return resolved


def sha256_file(path: Path) -> tuple[int, str]:
    h = hashlib.sha256()
    size = 0
    with path.open("rb") as f:
        while chunk := f.read(1 << 16):
            size += len(chunk)
            h.update(chunk)
    return size, h.hexdigest()


def copy_file_0600(src: Path, dst: Path) -> tuple[int, str]:
    """Copy a regular file strictly with 0600 permissions, returning (size, sha256)."""
    dst.parent.mkdir(parents=True, exist_ok=True)
    chmod_tree_dirs(dst.parent, stop_at=dst.parent.parent)
    h = hashlib.sha256()
    size = 0
    fd = os.open(dst, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        with os.fdopen(fd, "wb") as out, src.open("rb") as inp:
            while chunk := inp.read(1 << 16):
                out.write(chunk)
                size += len(chunk)
                h.update(chunk)
            out.flush()
            os.fsync(out.fileno())
    except Exception:
        dst.unlink(missing_ok=True)
        raise
    os.chmod(dst, 0o600)
    return size, h.hexdigest()


def chmod_tree_dirs(path: Path, stop_at: Path | None = None) -> None:
    cur = path
    while True:
        if cur.exists() and cur.is_dir() and not cur.is_symlink():
            os.chmod(cur, 0o700)
        if stop_at is None or cur == stop_at or cur.parent == cur:
            break
        cur = cur.parent


def verify_dump_file(dump_path: Path, pg_bin: Path | None = None) -> None:
    """Read back a custom-format dump: TOC check AND full data decompression."""
    restore_bin = pg_tool("pg_restore", pg_bin)
    env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "LC_ALL": "C"}

    toc = subprocess.run(
        [restore_bin, "--list", str(dump_path)],
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    if toc.returncode != 0 or not toc.stdout.strip():
        msg = (toc.stderr or "empty or unreadable dump").strip().splitlines()[:2]
        raise BackupError(f"Dump table-of-contents check failed: {' '.join(msg)}")

    # Full decompression read-back catches mid-file corruption or truncation.
    full = subprocess.run(
        [restore_bin, "--file", os.devnull, str(dump_path)],
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    if full.returncode != 0:
        msg = (full.stderr or "corrupted dump stream").strip().splitlines()[:2]
        raise BackupError(f"Dump full read-back failed: {' '.join(msg)}")


def read_code_revisions(
    migrations_dir: Path | None = None,
) -> tuple[dict[str, str | None], list[str]]:
    """Parse Alembic revision graph from migration files using AST (stdlib only)."""
    mdir = migrations_dir or (REPO_ROOT / "apps" / "api" / "migrations" / "versions")
    if not mdir.is_dir():
        raise BackupError(f"Migrations directory not found: {mdir}")
    graph: dict[str, str | None] = {}
    for py_file in sorted(mdir.glob("*.py")):
        if py_file.name.startswith("__"):
            continue
        tree = ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file))
        rev: str | None = None
        down: str | None = None
        for node in tree.body:
            if isinstance(node, ast.Assign):
                for target in node.targets:
                    if isinstance(target, ast.Name) and target.id == "revision":
                        if isinstance(node.value, ast.Constant) and isinstance(
                            node.value.value, str
                        ):
                            rev = node.value.value
                    elif (
                        isinstance(target, ast.Name)
                        and target.id == "down_revision"
                        and isinstance(node.value, ast.Constant)
                    ):
                        down = node.value.value
            elif isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
                if node.target.id == "revision" and isinstance(node.value, ast.Constant):
                    if isinstance(node.value.value, str):
                        rev = node.value.value
                elif node.target.id == "down_revision" and isinstance(
                    node.value, ast.Constant
                ):
                    down = node.value.value
        if rev is not None:
            graph[rev] = down
    down_targets = {d for d in graph.values() if d is not None}
    heads = sorted(r for r in graph if r not in down_targets)
    return graph, heads


def dump_database_consistent(
    db_name: str,
    dump_path: Path,
    pg_env: dict[str, str],
    pg_bin: Path | None = None,
) -> tuple[str | None, dict[str, int]]:
    """Take a custom-format dump and exact per-table row counts from ONE PG snapshot."""
    validate_db_name(db_name)
    psql_bin = pg_tool("psql", pg_bin)
    pg_dump_bin = pg_tool("pg_dump", pg_bin)

    proc = subprocess.Popen(
        [psql_bin, "-XAt", "-v", "ON_ERROR_STOP=1", "-d", db_name],
        env=pg_env,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    assert proc.stdin is not None and proc.stdout is not None and proc.stderr is not None
    try:
        proc.stdin.write(
            "BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;\n"
            "SELECT 'ATLAS_SNAP:' || pg_export_snapshot();\n"
        )
        proc.stdin.flush()

        snap_id: str | None = None
        while True:
            line = proc.stdout.readline()
            if not line:
                err = proc.stderr.read().strip()
                raise BackupError(
                    f"Could not start consistent database snapshot on {db_name!r}: {err}"
                )
            s = line.strip()
            if s.startswith("ATLAS_SNAP:"):
                snap_id = s.split(":", 1)[1].strip()
                break
        if not snap_id:
            raise BackupError("PostgreSQL did not return a snapshot identifier.")

        # Dump using the exact exported snapshot while the transaction stays open.
        dump_res = subprocess.run(
            [
                pg_dump_bin,
                "--format=custom",
                "--no-password",
                f"--snapshot={snap_id}",
                "--file",
                str(dump_path),
                db_name,
            ],
            env=pg_env,
            capture_output=True,
            text=True,
            check=False,
        )
        if dump_res.returncode != 0:
            err = (dump_res.stderr or "pg_dump failed").strip()
            raise BackupError(f"Database dump failed: {err}")
        os.chmod(dump_path, 0o600)

        # Query alembic revision and exact table row counts in the SAME snapshot.
        proc.stdin.write(
            f"SELECT 'ATLAS_REV:' || ({ALEMBIC_REV_SQL.rstrip(';')});\n"
            "SELECT 'ATLAS_TABLES_BEGIN';\n"
            f"{ROW_COUNT_SQL}\n"
            "SELECT 'ATLAS_TABLES_END';\n"
            "COMMIT;\n"
        )
        proc.stdin.flush()
        proc.stdin.close()

        out_text = proc.stdout.read()
        err_text = proc.stderr.read()
        rc = proc.wait(timeout=30)
        if rc != 0:
            raise BackupError(f"Snapshot metadata query failed: {err_text.strip()}")

        alembic_rev: str | None = None
        tables: dict[str, int] = {}
        in_tables = False
        for raw_line in out_text.splitlines():
            line = raw_line.strip()
            if line.startswith("ATLAS_REV:"):
                val = line.split(":", 1)[1].strip()
                alembic_rev = val or None
            elif line == "ATLAS_TABLES_BEGIN":
                in_tables = True
            elif line == "ATLAS_TABLES_END":
                in_tables = False
            elif in_tables and "|" in line:
                tname, count_s = line.rsplit("|", 1)
                tables[tname] = int(count_s)
        return alembic_rev, tables
    except Exception:
        if proc.poll() is None:
            proc.kill()
            proc.wait()
        raise


def discover_data_dirs(data_dir: Path) -> list[str]:
    """Return top-level subdirectories under data_dir to back up (artifacts, PRISM, etc.)."""
    found: set[str] = set()
    if data_dir.is_dir():
        for entry in sorted(data_dir.iterdir(), key=lambda p: p.name):
            name = entry.name
            if name in EXCLUDED_TOP_DIRS or is_excluded_name(name):
                continue
            if entry.is_symlink() or not entry.is_dir():
                continue
            found.add(name)
    # Always record 'artifacts' if present; keep deterministic order.
    return sorted(found)


def collect_data_files(
    data_dir: Path, tmp_backup_dir: Path
) -> tuple[list[str], list[dict[str, Any]]]:
    """Copy stored files from data_dir into tmp_backup_dir/files/ with 0600/0700 perms."""
    dirs = discover_data_dirs(data_dir)
    files_root = tmp_backup_dir / "files"
    files_root.mkdir(mode=0o700, exist_ok=True)
    os.chmod(files_root, 0o700)

    records: list[dict[str, Any]] = []
    for top in dirs:
        src_top = data_dir / top
        dst_top = files_root / top
        dst_top.mkdir(mode=0o700, parents=True, exist_ok=True)
        os.chmod(dst_top, 0o700)
        for cur_root, dirnames, filenames in os.walk(src_top, followlinks=False):
            cur_path = Path(cur_root)
            # Prune hidden, excluded, or symlinked subdirectories.
            kept_dirs = []
            for d in sorted(dirnames):
                cand = cur_path / d
                if cand.is_symlink() or is_excluded_name(d):
                    continue
                kept_dirs.append(d)
            dirnames[:] = kept_dirs

            for fname in sorted(filenames):
                if is_excluded_name(fname):
                    continue
                src_file = cur_path / fname
                try:
                    st = src_file.lstat()
                except OSError:
                    continue
                if not stat.S_ISREG(st.st_mode):
                    continue
                rel_data = src_file.relative_to(data_dir).as_posix()
                safe_rel_path(rel_data)
                backup_rel = f"files/{rel_data}"
                dst_file = tmp_backup_dir / backup_rel
                dst_file.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
                chmod_tree_dirs(dst_file.parent, stop_at=tmp_backup_dir)
                size, digest = copy_file_0600(src_file, dst_file)
                records.append(
                    {
                        "path": backup_rel,
                        "data_path": rel_data,
                        "size": size,
                        "sha256": digest,
                    }
                )
    return dirs, records


def format_bytes(n: int) -> str:
    value = float(n)
    for unit in ("B", "KiB", "MiB", "GiB", "TiB"):
        if value < 1024 or unit == "TiB":
            return f"{int(value)} {unit}" if unit == "B" else f"{value:.2f} {unit}"
        value /= 1024
    return f"{n} B"


def create_backup(
    *,
    to_dir: Path | None = None,
    db_name: str | None = None,
    data_dir: Path | None = None,
    password_file: Path | None = None,
    pg_bin: Path | None = None,
) -> dict[str, Any]:
    """Run a complete atomic, read-back-verified backup and return summary metadata."""
    os.umask(0o077)
    data = (data_dir or Path(os.environ.get("ATLAS_DATA", str(REPO_ROOT / ".data")))).resolve()
    database = validate_db_name(db_name or os.environ.get("ATLAS_DB", "atlas"))
    dest_parent = (to_dir if to_dir is not None else (data / "backups")).resolve()
    # A folder that exists, such as the Desktop or a USB drive, keeps its permissions.
    dest_parent.mkdir(mode=0o700, parents=True, exist_ok=True)

    pg_env = load_pg_env(data, password_file=password_file)

    now = datetime.now(UTC)
    stamp = now.strftime("%Y%m%d-%H%M%SZ")
    final_name = f"atlas-backup-{stamp}"
    final_dir = dest_parent / final_name
    if final_dir.exists():
        final_name = f"{final_name}-{py_secrets.token_hex(3)}"
        final_dir = dest_parent / final_name

    tmp_dir = dest_parent / f".tmp-{final_name}-{os.getpid()}-{py_secrets.token_hex(4)}"
    tmp_dir.mkdir(mode=0o700, parents=False, exist_ok=False)
    os.chmod(tmp_dir, 0o700)

    try:
        dump_path = tmp_dir / "db.dump"
        alembic_rev, tables = dump_database_consistent(
            database, dump_path, pg_env, pg_bin=pg_bin
        )
        dump_size, dump_sha = sha256_file(dump_path)

        dirs, file_records = collect_data_files(data, tmp_dir)

        manifest: dict[str, Any] = {
            "format_version": FORMAT_VERSION,
            "created_at": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "database": database,
            "alembic_revision": alembic_rev,
            "dump": {
                "path": "db.dump",
                "format": "custom",
                "size": dump_size,
                "sha256": dump_sha,
            },
            "tables": tables,
            "directories": dirs,
            "files": file_records,
            "excluded": EXCLUDED_SUMMARY,
        }

        manifest_path = tmp_dir / "manifest.json"
        manifest_bytes = (json.dumps(manifest, indent=2, sort_keys=True) + "\n").encode(
            "utf-8"
        )
        fd = os.open(manifest_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "wb") as f:
            f.write(manifest_bytes)
            f.flush()
            os.fsync(f.fileno())
        os.chmod(manifest_path, 0o600)

        # Read-back verification BEFORE atomic rename.
        verify_dump_file(dump_path, pg_bin=pg_bin)
        rb_size, rb_sha = sha256_file(dump_path)
        if rb_size != dump_size or rb_sha != dump_sha:
            raise BackupError("Read-back hash mismatch on db.dump.")

        for rec in file_records:
            f_path = resolve_confined(tmp_dir, rec["path"])
            s, d = sha256_file(f_path)
            if s != rec["size"] or d != rec["sha256"]:
                raise BackupError(f"Read-back hash mismatch on {rec['path']}.")

        # Atomic publish: half backups never appear under the final name.
        os.rename(tmp_dir, final_dir)
        os.chmod(final_dir, 0o700)
    except Exception:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise

    total_bytes = dump_size + len(manifest_bytes) + sum(r["size"] for r in file_records)
    return {
        "path": str(final_dir),
        "total_bytes": total_bytes,
        "alembic_revision": alembic_rev,
        "tables": len(tables),
        "rows": sum(tables.values()),
        "files": len(file_records),
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Back up ATLAS database, artifacts, and agent files consistently."
    )
    parser.add_argument(
        "--to",
        type=Path,
        default=None,
        help="Parent folder for the backup (default: <ATLAS_DATA>/backups/).",
    )
    parser.add_argument(
        "--db",
        default=None,
        help="Database name to back up (default: ATLAS_DB or 'atlas').",
    )
    parser.add_argument(
        "--data",
        type=Path,
        default=None,
        help="ATLAS data folder (default: ATLAS_DATA or .data).",
    )
    args = parser.parse_args(argv)
    try:
        info = create_backup(to_dir=args.to, db_name=args.db, data_dir=args.data)
    except (BackupError, OSError) as exc:
        print(f"Backup failed: {exc}", file=sys.stderr)
        return 1
    print(f"Backup created: {info['path']}")
    print(
        f"Size: {format_bytes(info['total_bytes'])} ({info['total_bytes']} bytes) | "
        f"Schema: {info['alembic_revision'] or 'none'} | "
        f"Tables: {info['tables']} ({info['rows']} rows) | "
        f"Files: {info['files']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
