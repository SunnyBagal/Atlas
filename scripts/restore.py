#!/usr/bin/env python3
"""Verify or restore an ATLAS backup into a brand-new database and files folder.

Usage:
    scripts/restore.py BACKUP [--into NAME] [--check] [--data DIR] [--into-dir DIR]

Guarantees:
  - --check verifies manifest structure, path confinement, every file hash, dump
    read-back, and schema compatibility without changing anything.
  - Full restore NEVER drops, empties, or overwrites an existing database or folder.
  - Refuses backups from a newer or unknown schema revision.
  - Restores into a NEW database and NEW files folder, verifies exact per-table
    row counts and every file SHA-256 against the manifest, runs any pending
    Alembic migrations on the restored copy, and prints instructions to switch.
"""

from __future__ import annotations

import argparse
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

# Share pure constants and validators from sibling backup.py without extra modules.
sys.path.insert(0, str(Path(__file__).resolve().parent))
import backup as bk

RESERVED_DBS = frozenset({"atlas", "postgres", "template0", "template1"})


class RestoreError(bk.BackupError):
    """Raised with a plain, owner-readable reason when verification or restore fails."""


def _validate_manifest_schema(raw: Any) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise RestoreError("manifest.json must be a JSON object.")
    if raw.get("format_version") != bk.FORMAT_VERSION:
        raise RestoreError(
            f"Unsupported backup format_version {raw.get('format_version')!r} "
            f"(expected {bk.FORMAT_VERSION})."
        )
    for key in ("created_at", "dump", "tables", "files"):
        if key not in raw:
            raise RestoreError(f"Incomplete backup: manifest.json is missing {key!r}.")

    dump = raw["dump"]
    if (
        not isinstance(dump, dict)
        or not isinstance(dump.get("path"), str)
        or not isinstance(dump.get("size"), int)
        or dump["size"] < 0
        or not isinstance(dump.get("sha256"), str)
        or len(dump["sha256"]) != 64
    ):
        raise RestoreError("Damaged manifest: invalid dump entry.")

    tables = raw["tables"]
    if not isinstance(tables, dict):
        raise RestoreError("Damaged manifest: 'tables' must be an object.")
    for tname, cnt in tables.items():
        if not isinstance(tname, str) or "." not in tname:
            raise RestoreError(f"Damaged manifest: invalid table name {tname!r}.")
        schema, table = tname.split(".", 1)
        if not bk.DB_NAME_RE.fullmatch(schema) or not bk.DB_NAME_RE.fullmatch(table):
            raise RestoreError(f"Damaged manifest: unsafe table name {tname!r}.")
        if not isinstance(cnt, int) or isinstance(cnt, bool) or cnt < 0:
            raise RestoreError(f"Damaged manifest: invalid row count for {tname!r}.")

    files = raw["files"]
    if not isinstance(files, list):
        raise RestoreError("Damaged manifest: 'files' must be a list.")
    seen_paths: set[str] = set()
    seen_data: set[str] = set()
    for entry in files:
        if (
            not isinstance(entry, dict)
            or not isinstance(entry.get("path"), str)
            or not isinstance(entry.get("data_path"), str)
            or not isinstance(entry.get("size"), int)
            or isinstance(entry["size"], bool)
            or entry["size"] < 0
            or not isinstance(entry.get("sha256"), str)
            or len(entry["sha256"]) != 64
        ):
            raise RestoreError("Damaged manifest: invalid file record.")
        if entry["path"] in seen_paths or entry["data_path"] in seen_data:
            raise RestoreError(f"Damaged manifest: duplicate path {entry['path']!r}.")
        seen_paths.add(entry["path"])
        seen_data.add(entry["data_path"])

    dirs = raw.get("directories", [])
    if not isinstance(dirs, list) or not all(isinstance(d, str) for d in dirs):
        raise RestoreError("Damaged manifest: 'directories' must be a list of strings.")
    for d in dirs:
        rel = bk.safe_rel_path(d)
        if len(rel.parts) != 1 or d in bk.EXCLUDED_TOP_DIRS or bk.is_excluded_name(d):
            raise RestoreError(f"Unsafe directory name in manifest: {d!r}")

    rev = raw.get("alembic_revision")
    if rev is not None and (not isinstance(rev, str) or not rev.strip()):
        raise RestoreError("Damaged manifest: invalid alembic_revision.")
    return raw


def check_schema_compatibility(
    backup_rev: str | None, migrations_dir: Path | None = None
) -> tuple[str | None, list[str], bool]:
    """Ensure backup revision is not newer than (or unknown to) local ATLAS code.

    Returns (head_rev, all_heads, needs_upgrade).
    """
    graph, heads = bk.read_code_revisions(migrations_dir)
    if not heads:
        raise RestoreError("Could not determine local Alembic head revision.")
    if len(heads) > 1:
        raise RestoreError(f"Multiple Alembic heads found in code: {heads}")
    head = heads[0]
    if backup_rev is None:
        return head, heads, True
    if backup_rev not in graph:
        raise RestoreError(
            f"Backup schema revision {backup_rev!r} is newer than or unknown to this "
            f"version of ATLAS (current head is {head!r}). Upgrade ATLAS before restoring."
        )
    return head, heads, backup_rev != head


def _extract_alembic_rev_from_dump(
    dump_path: Path, *, pg_bin: Path | None = None
) -> str | None:
    """Read public.alembic_version from a custom-format dump without touching PostgreSQL."""
    pg_restore_bin = bk.pg_tool("pg_restore", pg_bin)
    res = subprocess.run(
        [
            pg_restore_bin,
            "--data-only",
            "--schema=public",
            "--table=alembic_version",
            "--file",
            "-",
            str(dump_path),
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    if res.returncode != 0:
        raise RestoreError(
            f"Could not inspect schema revision in {dump_path.name!r}: {res.stderr.strip()}"
        )
    revs: list[str] = []
    in_copy = False
    for raw_line in res.stdout.splitlines():
        line = raw_line.strip()
        if in_copy:
            if line == r"\.":
                in_copy = False
                continue
            if line:
                revs.append(line)
            continue
        if (
            line.startswith("COPY ")
            and "alembic_version" in line
            and line.endswith("FROM stdin;")
        ):
            in_copy = True
            continue
        match = re.match(
            r'^INSERT INTO\s+(?:public\.)?"?alembic_version"?\b.*VALUES\s*\(\'([^\']+)\'\)\s*;$',
            line,
        )
        if match:
            revs.append(match.group(1))
    if not revs:
        return None
    if len(revs) > 1:
        raise RestoreError(f"Multiple Alembic revisions found in dump: {revs}")
    return revs[0]


def verify_legacy_dump(
    dump_path: Path,
    *,
    pg_bin: Path | None = None,
    migrations_dir: Path | None = None,
) -> dict[str, Any]:
    """Verify an older plain .dump file (database only: no files and no manifest)."""
    if not dump_path.exists():
        raise RestoreError(f"Backup not found: {dump_path}")
    if not dump_path.is_file():
        raise RestoreError(f"Backup is not a file or folder: {dump_path}")
    if dump_path.suffix != ".dump":
        raise RestoreError(
            f"Unsupported backup file {dump_path.name!r}: expected a backup folder or a .dump file."
        )
    bk.verify_dump_file(dump_path, pg_bin=pg_bin)
    backup_rev = _extract_alembic_rev_from_dump(dump_path, pg_bin=pg_bin)
    head_rev, _, needs_upgrade = check_schema_compatibility(
        backup_rev, migrations_dir=migrations_dir
    )
    resolved = dump_path.resolve()
    return {
        "legacy_dump": True,
        "manifest": None,
        "backup_dir": resolved,
        "dump_path": resolved,
        "alembic_revision": backup_rev,
        "code_head": head_rev,
        "needs_upgrade": needs_upgrade,
    }


def verify_backup(
    backup_dir: Path,
    *,
    pg_bin: Path | None = None,
    migrations_dir: Path | None = None,
) -> dict[str, Any]:
    """Verify a backup folder (manifest, paths, schema, dump, files) or a legacy .dump file."""
    if not backup_dir.exists():
        raise RestoreError(f"Backup not found: {backup_dir}")
    if backup_dir.is_file():
        return verify_legacy_dump(
            backup_dir, pg_bin=pg_bin, migrations_dir=migrations_dir
        )
    if not backup_dir.is_dir():
        raise RestoreError(f"Backup folder not found: {backup_dir}")
    if backup_dir.name.startswith(".tmp-"):
        raise RestoreError(
            f"Incomplete backup: {backup_dir.name!r} is a temporary staging folder."
        )

    manifest_path = backup_dir / "manifest.json"
    if manifest_path.is_symlink() or not manifest_path.is_file():
        raise RestoreError("Incomplete backup: manifest.json is missing.")
    try:
        raw = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise RestoreError(f"Damaged backup: manifest.json cannot be read ({exc}).") from None

    manifest = _validate_manifest_schema(raw)

    head_rev, _, needs_upgrade = check_schema_compatibility(
        manifest.get("alembic_revision"), migrations_dir=migrations_dir
    )

    # Verify dump path confinement, regular file, size, sha256, and pg_restore read-back.
    dump_meta = manifest["dump"]
    dump_path = bk.resolve_confined(backup_dir, dump_meta["path"])
    if not dump_path.exists():
        raise RestoreError(f"Incomplete backup: missing dump file {dump_meta['path']!r}.")
    st = dump_path.lstat()
    if not stat.S_ISREG(st.st_mode):
        raise RestoreError(f"Damaged backup: {dump_meta['path']!r} is not a regular file.")
    size, digest = bk.sha256_file(dump_path)
    if size != dump_meta["size"] or digest != dump_meta["sha256"]:
        raise RestoreError(
            f"Damaged or edited backup: {dump_meta['path']!r} hash or size does not match manifest."
        )
    bk.verify_dump_file(dump_path, pg_bin=pg_bin)

    # Verify every listed file: path confinement, data_path safety, regular file, size, sha256.
    for rec in manifest["files"]:
        rel_data = bk.safe_rel_path(rec["data_path"])
        if rel_data.parts[0] in bk.EXCLUDED_TOP_DIRS or any(
            bk.is_excluded_name(part) for part in rel_data.parts
        ):
            raise RestoreError(
                f"Refused unsafe or excluded data_path in manifest: {rec['data_path']!r}"
            )
        f_path = bk.resolve_confined(backup_dir, rec["path"])
        if not f_path.exists():
            raise RestoreError(f"Incomplete backup: missing file {rec['path']!r}.")
        fst = f_path.lstat()
        if not stat.S_ISREG(fst.st_mode):
            raise RestoreError(f"Damaged backup: {rec['path']!r} is not a regular file.")
        fsize, fdigest = bk.sha256_file(f_path)
        if fsize != rec["size"] or fdigest != rec["sha256"]:
            raise RestoreError(
                f"Damaged or edited backup: {rec['path']!r} hash or size does not match manifest."
            )

    return {
        "legacy_dump": False,
        "manifest": manifest,
        "backup_dir": backup_dir.resolve(),
        "dump_path": dump_path,
        "alembic_revision": manifest.get("alembic_revision"),
        "code_head": head_rev,
        "needs_upgrade": needs_upgrade,
    }


def _db_exists(db_name: str, pg_env: dict[str, str], pg_bin: Path | None) -> bool:
    psql_bin = bk.pg_tool("psql", pg_bin)
    res = subprocess.run(
        [
            psql_bin,
            "-XAt",
            "-v",
            "ON_ERROR_STOP=1",
            "-v",
            f"target={db_name}",
            "-d",
            "postgres",
        ],
        input="SELECT count(*) FROM pg_database WHERE datname = :'target';\n",
        env=pg_env,
        capture_output=True,
        text=True,
        check=False,
    )
    if res.returncode != 0:
        raise RestoreError(f"Could not check existing databases: {res.stderr.strip()}")
    return res.stdout.strip() != "0"


def _query_table_counts(
    db_name: str, pg_env: dict[str, str], pg_bin: Path | None
) -> dict[str, int]:
    psql_bin = bk.pg_tool("psql", pg_bin)
    res = subprocess.run(
        [psql_bin, "-XAt", "-v", "ON_ERROR_STOP=1", "-d", db_name, "-c", bk.ROW_COUNT_SQL],
        env=pg_env,
        capture_output=True,
        text=True,
        check=False,
    )
    if res.returncode != 0:
        raise RestoreError(f"Could not verify restored table counts: {res.stderr.strip()}")
    counts: dict[str, int] = {}
    for line in res.stdout.splitlines():
        s = line.strip()
        if "|" in s:
            tname, c = s.rsplit("|", 1)
            counts[tname] = int(c)
    return counts


def _query_alembic_rev(
    db_name: str, pg_env: dict[str, str], pg_bin: Path | None
) -> str | None:
    psql_bin = bk.pg_tool("psql", pg_bin)
    res = subprocess.run(
        [psql_bin, "-XAt", "-v", "ON_ERROR_STOP=1", "-d", db_name, "-c", bk.ALEMBIC_REV_SQL],
        env=pg_env,
        capture_output=True,
        text=True,
        check=False,
    )
    if res.returncode != 0:
        raise RestoreError(f"Could not read Alembic revision: {res.stderr.strip()}")
    val = res.stdout.strip()
    return val or None


def _run_alembic_upgrade(db_name: str, data_dir: Path, pg_env: dict[str, str]) -> None:
    api_dir = bk.REPO_ROOT / "apps" / "api"
    alembic_bin = api_dir / ".venv" / "bin" / "alembic"
    if not alembic_bin.is_file():
        found = shutil.which("alembic")
        if not found:
            raise RestoreError("Alembic binary not found in apps/api/.venv/bin or PATH.")
        alembic_bin = Path(found)

    env = dict(os.environ)
    env.pop("ATLAS_DATABASE_URL", None)
    env["ATLAS_DB"] = db_name
    env["ATLAS_DATA"] = str(data_dir)
    env["PGHOST"] = pg_env["PGHOST"]
    env["PGPORT"] = pg_env["PGPORT"]
    env["PGUSER"] = pg_env["PGUSER"]
    env["PGPASSWORD"] = pg_env["PGPASSWORD"]

    res = subprocess.run(
        [str(alembic_bin), "upgrade", "head"],
        cwd=api_dir,
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    if res.returncode != 0:
        msg = (res.stderr or res.stdout or "alembic upgrade head failed").strip()
        raise RestoreError(f"Pending migrations failed on restored database {db_name!r}: {msg}")


def restore_backup(
    backup_dir: Path,
    *,
    into_name: str | None = None,
    check_only: bool = False,
    data_dir: Path | None = None,
    into_dir: Path | None = None,
    password_file: Path | None = None,
    pg_bin: Path | None = None,
    migrations_dir: Path | None = None,
) -> dict[str, Any]:
    """Verify (and unless check_only, restore) a backup into a brand-new DB and folder."""
    os.umask(0o077)
    verified = verify_backup(backup_dir, pg_bin=pg_bin, migrations_dir=migrations_dir)
    is_legacy = bool(verified.get("legacy_dump"))
    manifest = verified["manifest"]

    if check_only:
        if is_legacy:
            return {
                "checked": True,
                "legacy_dump": True,
                "has_manifest": False,
                "has_files": False,
                "backup": str(verified["dump_path"]),
                "alembic_revision": verified["alembic_revision"],
                "code_head": verified["code_head"],
                "needs_upgrade": verified["needs_upgrade"],
                "tables": None,
                "rows": None,
                "files": 0,
            }
        return {
            "checked": True,
            "legacy_dump": False,
            "has_manifest": True,
            "has_files": True,
            "backup": str(verified["backup_dir"]),
            "alembic_revision": manifest.get("alembic_revision"),
            "code_head": verified["code_head"],
            "needs_upgrade": verified["needs_upgrade"],
            "tables": len(manifest["tables"]),
            "rows": sum(manifest["tables"].values()),
            "files": len(manifest["files"]),
        }

    data = (data_dir or Path(os.environ.get("ATLAS_DATA", str(bk.REPO_ROOT / ".data")))).resolve()
    target_db = into_name or f"atlas_restore_{datetime.now(UTC).strftime('%Y%m%d_%H%M%S')}"
    bk.validate_db_name(target_db)
    if target_db in RESERVED_DBS:
        raise RestoreError(
            f"Refused target database {target_db!r}: restore always creates a new database "
            "and never touches the live 'atlas' or system databases."
        )

    target_files_dir: Path | None = None
    if not is_legacy:
        target_files_dir = (
            into_dir.resolve()
            if into_dir is not None
            else (data / "restored" / target_db).resolve()
        )
        if target_files_dir.exists() or target_files_dir.is_symlink():
            raise RestoreError(
                f"Target files folder already exists: {target_files_dir}. "
                "Choose a new --into name or --into-dir; restore never overwrites existing folders."
            )

    pg_env = bk.load_pg_env(data, password_file=password_file)
    if _db_exists(target_db, pg_env, pg_bin):
        raise RestoreError(
            f"Target database {target_db!r} already exists. "
            "Choose a new --into name; restore never drops or overwrites an existing database."
        )

    # 1. Create the new database and pgvector extension.
    createdb_bin = bk.pg_tool("createdb", pg_bin)
    psql_bin = bk.pg_tool("psql", pg_bin)
    pg_restore_bin = bk.pg_tool("pg_restore", pg_bin)

    cr = subprocess.run(
        [createdb_bin, "--no-password", target_db],
        env=pg_env,
        capture_output=True,
        text=True,
        check=False,
    )
    if cr.returncode != 0:
        raise RestoreError(f"Could not create database {target_db!r}: {cr.stderr.strip()}")

    ext = subprocess.run(
        [
            psql_bin,
            "-X",
            "-v",
            "ON_ERROR_STOP=1",
            "-d",
            target_db,
            "-c",
            "CREATE EXTENSION IF NOT EXISTS vector;",
        ],
        env=pg_env,
        capture_output=True,
        text=True,
        check=False,
    )
    if ext.returncode != 0:
        raise RestoreError(f"Could not enable vector extension in {target_db!r}: {ext.stderr.strip()}")

    # 2. Restore custom-format dump in a single transaction.
    rr = subprocess.run(
        [
            pg_restore_bin,
            "--no-owner",
            "--no-privileges",
            "--exit-on-error",
            "--single-transaction",
            "--dbname",
            target_db,
            str(verified["dump_path"]),
        ],
        env=pg_env,
        capture_output=True,
        text=True,
        check=False,
    )
    if rr.returncode != 0:
        raise RestoreError(f"Database restore failed into {target_db!r}: {rr.stderr.strip()}")

    # 3. Compare exact row counts with manifest BEFORE running pending migrations.
    actual_counts = _query_table_counts(target_db, pg_env, pg_bin)
    if is_legacy:
        rev_before = _query_alembic_rev(target_db, pg_env, pg_bin)
        _, _, needs_upgrade = check_schema_compatibility(
            rev_before, migrations_dir=migrations_dir
        )
        alembic_data = data if (data / "db-password").is_file() else (bk.REPO_ROOT / ".data")
        if needs_upgrade:
            _run_alembic_upgrade(target_db, alembic_data, pg_env)
        rev_after = _query_alembic_rev(target_db, pg_env, pg_bin)
        return {
            "checked": False,
            "legacy_dump": True,
            "has_manifest": False,
            "has_files": False,
            "backup": str(verified["dump_path"]),
            "target_db": target_db,
            "target_files_dir": None,
            "tables": len(actual_counts),
            "rows": sum(actual_counts.values()),
            "files": 0,
            "alembic_before": rev_before,
            "alembic_after": rev_after,
            "upgraded": needs_upgrade,
        }

    expected_counts = manifest["tables"]
    if actual_counts != expected_counts:
        diffs = []
        for t in sorted(set(actual_counts) | set(expected_counts)):
            a, e = actual_counts.get(t), expected_counts.get(t)
            if a != e:
                diffs.append(f"{t}: expected {e}, got {a}")
        raise RestoreError(
            "Restored row counts do not match manifest: " + "; ".join(diffs[:10])
        )

    # 4. Restore files into a staging directory (0700/0600), verify hashes, then rename.
    assert target_files_dir is not None
    target_files_dir.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    tmp_files = target_files_dir.parent / (
        f".tmp-restore-{target_db}-{os.getpid()}-{py_secrets.token_hex(4)}"
    )
    tmp_files.mkdir(mode=0o700, parents=False, exist_ok=False)
    os.chmod(tmp_files, 0o700)

    try:
        for d in manifest.get("directories", []):
            d_path = tmp_files / bk.safe_rel_path(d)
            d_path.mkdir(mode=0o700, parents=True, exist_ok=True)
            os.chmod(d_path, 0o700)

        for rec in manifest["files"]:
            src = bk.resolve_confined(verified["backup_dir"], rec["path"])
            rel_data = bk.safe_rel_path(rec["data_path"])
            dst = tmp_files / rel_data
            dst.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            bk.chmod_tree_dirs(dst.parent, stop_at=tmp_files)
            bk.copy_file_0600(src, dst)
            # Re-read copied file to verify exact size & sha256.
            csize, csha = bk.sha256_file(dst)
            if csize != rec["size"] or csha != rec["sha256"]:
                raise RestoreError(f"Copied file hash mismatch on {rec['data_path']!r}.")

        os.rename(tmp_files, target_files_dir)
        os.chmod(target_files_dir, 0o700)
    except Exception:
        shutil.rmtree(tmp_files, ignore_errors=True)
        raise

    # 5. Run any pending Alembic migrations on the NEW database copy only.
    rev_before = manifest.get("alembic_revision")
    # Ensure alembic can read db-password via data dir (fall back to repo .data if test data has none).
    alembic_data = data if (data / "db-password").is_file() else (bk.REPO_ROOT / ".data")
    if verified["needs_upgrade"]:
        _run_alembic_upgrade(target_db, alembic_data, pg_env)
    rev_after = _query_alembic_rev(target_db, pg_env, pg_bin)

    return {
        "checked": False,
        "legacy_dump": False,
        "has_manifest": True,
        "has_files": True,
        "backup": str(verified["backup_dir"]),
        "target_db": target_db,
        "target_files_dir": str(target_files_dir),
        "tables": len(expected_counts),
        "rows": sum(expected_counts.values()),
        "files": len(manifest["files"]),
        "alembic_before": rev_before,
        "alembic_after": rev_after,
        "upgraded": verified["needs_upgrade"],
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Verify or restore an ATLAS backup into a new database and files folder."
    )
    parser.add_argument("backup", type=Path, help="Path to the backup folder.")
    parser.add_argument(
        "--into",
        default=None,
        help="Name for the new restored database (must not already exist).",
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="Verify manifest, hashes, schema compatibility, and dump without modifying anything.",
    )
    parser.add_argument(
        "--data",
        type=Path,
        default=None,
        help="ATLAS data folder (default: ATLAS_DATA or .data).",
    )
    parser.add_argument(
        "--into-dir",
        type=Path,
        default=None,
        help="New folder for restored files (default: <ATLAS_DATA>/restored/<NAME>).",
    )
    args = parser.parse_args(argv)

    try:
        info = restore_backup(
            args.backup,
            into_name=args.into,
            check_only=args.check,
            data_dir=args.data,
            into_dir=args.into_dir,
        )
    except (RestoreError, bk.BackupError, OSError) as exc:
        print(f"Restore failed: {exc}", file=sys.stderr)
        return 1

    if info["checked"]:
        upgrade_note = (
            f" (will upgrade to {info['code_head']} on restore)"
            if info["needs_upgrade"]
            else " (matches current schema)"
        )
        if info.get("legacy_dump"):
            print(f"Backup OK (legacy plain .dump): {info['backup']}")
            print(
                "Note: this legacy .dump backup has no files and no manifest "
                "(only PostgreSQL dump readability and schema revision were checked)."
            )
            print(f"Schema: {info['alembic_revision'] or 'none'}{upgrade_note}")
            return 0
        print(f"Backup OK: {info['backup']}")
        print(
            f"Schema: {info['alembic_revision'] or 'none'}{upgrade_note} | "
            f"Tables: {info['tables']} ({info['rows']} rows) | "
            f"Files: {info['files']}"
        )
        return 0

    print(f"Restore succeeded into new database: {info['target_db']}")
    if info.get("legacy_dump"):
        print(
            "Note: this legacy .dump backup has no files and no manifest "
            "(only the database was restored; .data/artifacts and agent files were not included)."
        )
        print(
            f"Restored: {info['tables']} tables ({info['rows']} rows) | "
            f"Schema: {info['alembic_before'] or 'none'} -> {info['alembic_after'] or 'none'}"
        )
        print("\nYour live database and .data folder were NOT modified.")
        print("To switch ATLAS to this restored copy:")
        print("  1. Stop the running ATLAS API and worker.")
        print(
            f"  2. Start ATLAS pointed at the restored database: ATLAS_DB={info['target_db']} scripts/dev.sh"
        )
        print("     (Or swap databases in PostgreSQL once you have verified the restored copy.)")
        print("  3. Verify GET /api/health and inspect your records before deleting any old copy.")
        return 0

    print(f"Restored files folder: {info['target_files_dir']}")
    print(
        f"Verified: {info['tables']} tables ({info['rows']} rows), {info['files']} files | "
        f"Schema: {info['alembic_before'] or 'none'} -> {info['alembic_after'] or 'none'}"
    )
    print("\nYour live database and .data folder were NOT modified.")
    print("To switch ATLAS to this restored copy:")
    print("  1. Stop the running ATLAS API and worker.")
    print(f"  2. Copy or move the restored folders inside {info['target_files_dir']} (e.g. artifacts/) into .data/ (after moving the old folders aside).")
    print(f"  3. Start ATLAS pointed at the restored database: ATLAS_DB={info['target_db']} scripts/dev.sh")
    print("     (Or swap databases in PostgreSQL once you have verified the restored copy.)")
    print("  4. Verify GET /api/health and inspect your records before deleting any old copy.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
