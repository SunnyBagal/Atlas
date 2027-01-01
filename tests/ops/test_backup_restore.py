"""Operational acceptance tests for scripts/backup.py and scripts/restore.py (T-601).

Uses ONLY isolated test databases (atlas_test_backup, atlas_test_restore*) and
temporary data directories under tmp_path. Never touches the live `atlas` DB or
the real `.data/` folder (reads `.data/db-password` read-only).
"""

from __future__ import annotations

import ast
import errno
import json
import os
import shutil
import stat
import subprocess
import sys
import threading
import time
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
SCRIPTS_DIR = REPO_ROOT / "scripts"
API_DIR = REPO_ROOT / "apps" / "api"
VENV_PY = API_DIR / ".venv" / "bin" / "python"
VENV_ALEMBIC = API_DIR / ".venv" / "bin" / "alembic"
PG_BIN = Path("/opt/homebrew/opt/postgresql@17/bin")

sys.path.insert(0, str(SCRIPTS_DIR))
import backup as bk
import restore as rs


HEAD = bk.read_code_revisions()[1][0]  # new migrations must not break these tests


def _pg_env() -> dict[str, str]:
    return bk.load_pg_env(REPO_ROOT / ".data")


def _psql(db: str, sql: str) -> str:
    res = subprocess.run(
        [str(PG_BIN / "psql"), "-XAt", "-v", "ON_ERROR_STOP=1", "-d", db, "-c", sql],
        env=_pg_env(),
        capture_output=True,
        text=True,
        check=True,
    )
    return res.stdout.strip()


def _drop_db_if_exists(name: str) -> None:
    assert name.startswith("atlas_test_"), f"Refusing to drop non-test DB {name!r}"
    _psql(
        "postgres",
        f"DROP DATABASE IF EXISTS {name} WITH (FORCE);",
    )


def _create_empty_db(name: str) -> None:
    assert name.startswith("atlas_test_"), f"Refusing to create non-test DB {name!r}"
    _drop_db_if_exists(name)
    subprocess.run(
        [str(PG_BIN / "createdb"), "--no-password", name],
        env=_pg_env(),
        check=True,
        capture_output=True,
    )
    _psql(name, "CREATE EXTENSION IF NOT EXISTS vector;")


def _run_alembic(db: str, *args: str) -> None:
    env = dict(os.environ)
    env.pop("ATLAS_DATABASE_URL", None)
    env["ATLAS_DB"] = db
    env["ATLAS_DATA"] = str(REPO_ROOT / ".data")
    res = subprocess.run(
        [str(VENV_ALEMBIC), *args],
        cwd=API_DIR,
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    assert res.returncode == 0, f"alembic {args} failed: {res.stderr}\n{res.stdout}"


def _seed_db(db: str, data_dir: Path) -> None:
    env = dict(os.environ)
    env.pop("ATLAS_DATABASE_URL", None)
    env["ATLAS_DB"] = db
    env["ATLAS_DATA"] = str(data_dir)
    shutil.copyfile(REPO_ROOT / ".data" / "db-password", data_dir / "db-password")
    os.chmod(data_dir / "db-password", 0o600)
    res = subprocess.run(
        [str(VENV_PY), "-m", "atlas.seed"],
        cwd=API_DIR,
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    assert res.returncode == 0, f"seed failed: {res.stderr}\n{res.stdout}"


@pytest.fixture
def managed_dbs():
    """Track test databases created during a test and drop them afterward."""
    names: list[str] = []

    def track(name: str) -> str:
        assert name.startswith("atlas_test_")
        if name not in names:
            names.append(name)
        return name

    try:
        yield track
    finally:
        for name in reversed(names):
            _drop_db_if_exists(name)


def _populate_all_schemas(db: str, data_dir: Path) -> dict[str, str]:
    """Insert synthetic rows across every ATLAS schema (core..intel) and files."""
    # Seeded tables already populate core and learn; add rows in every remaining schema.
    art_bytes = b"Verified Phase 7 backup artifact payload\n"
    art_sha = bk.hashlib.sha256(art_bytes).hexdigest()
    (data_dir / "artifacts").mkdir(mode=0o700, exist_ok=True)
    (data_dir / "artifacts" / art_sha).write_bytes(art_bytes)

    # PRISM stored files (PDFs/papers)
    pdf_bytes = b"%PDF-1.4\n% synthetic prism pdf for backup test\n%%EOF\n"
    (data_dir / "papers").mkdir(mode=0o700, exist_ok=True)
    (data_dir / "papers" / "sample_paper.pdf").write_bytes(pdf_bytes)
    (data_dir / "prism").mkdir(mode=0o700, exist_ok=True)
    (data_dir / "prism" / "extracted.txt").write_text("Synthetic PRISM note\n")

    # Plant excluded secrets/runtime files that MUST NOT enter the backup!
    (data_dir / "token").write_text("super-secret-access-token\n")
    (data_dir / ".env").write_text("OPENAI_API_KEY=sk-secret-env\n")
    (data_dir / "postgres.log").write_text("log line\n")
    (data_dir / "arxiv.lock").write_text("")
    (data_dir / "artifacts" / "private.key").write_text("PRIVATE KEY DATA\n")
    (data_dir / "artifacts" / "api_token.txt").write_text("TOKEN DATA\n")
    (data_dir / "artifacts" / ".env.local").write_text("ENV DATA\n")

    sql = f"""
    INSERT INTO core.artifacts(agent, kind, title, mime, size, sha256)
    VALUES ('forge', 'note', 'Backup Roundtrip Artifact', 'text/plain', {len(art_bytes)}, '{art_sha}');

    INSERT INTO eval.datasets(name, origin, is_demo, notes)
    VALUES ('Backup Eval Dataset', 'synthetic', false, 'T-601');

    INSERT INTO career.skills(name)
    VALUES ('Backup PyTorch Skill');

    INSERT INTO chief.tasks(title, finish_condition, status)
    VALUES ('Backup Chief Task', 'Verified after restore', 'open');

    INSERT INTO content.ideas(title, note, privacy, status)
    VALUES ('Backup Signal Idea', 'Roundtrip note', 'ok_to_publish', 'inbox');

    INSERT INTO build.products(name, outcome, status)
    VALUES ('Backup Foundry Product', 'Survives backup and restore', 'active');

    INSERT INTO research.papers(title, authors, kind, source, publication_status, read, topics)
    VALUES ('Backup Prism Paper', ARRAY['A. Author'], 'article', 'manual', 'current', 'unread', ARRAY['ops']);

    INSERT INTO intel.decisions(question, audience, situation, outcome, personal, learning, market, hypothesis)
    VALUES ('Build or reuse backup?', 'Owner', 'Local workstation', 'Zero data loss',
            100, 0, 0, 'Custom dump works');
    """
    _psql(db, sql)
    return {"art_sha": art_sha}


# ---------------------------------------------------------------------------
# 1. Full round trip across ALL schemas + files + permissions + exclusions + --check
# ---------------------------------------------------------------------------


def test_full_round_trip_all_schemas_permissions_and_exclusions(tmp_path, managed_dbs):
    src_db = managed_dbs("atlas_test_backup")
    dst_db = managed_dbs("atlas_test_restore_rt")
    _create_empty_db(src_db)
    _run_alembic(src_db, "upgrade", "head")

    data_dir = tmp_path / "data"
    data_dir.mkdir(mode=0o700)
    _seed_db(src_db, data_dir)
    meta = _populate_all_schemas(src_db, data_dir)

    # Plant a symlink inside artifacts pointing outside data_dir -> must be skipped
    outside = tmp_path / "outside.txt"
    outside.write_text("OUTSIDE_DO_NOT_COPY\n")
    (data_dir / "artifacts" / "escape_link").symlink_to(outside)

    backup_parent = tmp_path / "my_backups"

    # Run backup.py via CLI (one command)
    b_res = subprocess.run(
        [
            sys.executable,
            str(SCRIPTS_DIR / "backup.py"),
            "--to",
            str(backup_parent),
            "--db",
            src_db,
            "--data",
            str(data_dir),
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    assert b_res.returncode == 0, f"backup.py failed: {b_res.stderr}\n{b_res.stdout}"
    assert "Backup created:" in b_res.stdout
    assert "Size:" in b_res.stdout

    # Exactly one backup directory, zero .tmp-* leftovers
    entries = list(backup_parent.iterdir())
    assert len(entries) == 1
    backup_dir = entries[0]
    assert backup_dir.name.startswith("atlas-backup-")

    # Permissions: all dirs 0700, all files 0600
    assert stat.S_IMODE(backup_dir.stat().st_mode) == 0o700
    for cur_root, dirnames, filenames in os.walk(backup_dir):
        for d in dirnames:
            mode = stat.S_IMODE((Path(cur_root) / d).stat().st_mode)
            assert mode == 0o700, f"Dir {d} has mode {oct(mode)}"
        for f in filenames:
            mode = stat.S_IMODE((Path(cur_root) / f).stat().st_mode)
            assert mode == 0o600, f"File {f} has mode {oct(mode)}"

    # Manifest checks
    manifest = json.loads((backup_dir / "manifest.json").read_text())
    assert manifest["format_version"] == 1
    assert manifest["alembic_revision"] == HEAD
    schemas_present = {t.split(".")[0] for t in manifest["tables"]}
    for expected_schema in (
        "core",
        "learn",
        "eval",
        "career",
        "chief",
        "content",
        "build",
        "research",
        "intel",
    ):
        assert expected_schema in schemas_present, f"Missing schema {expected_schema}"

    backed_data_paths = {r["data_path"] for r in manifest["files"]}
    assert f"artifacts/{meta['art_sha']}" in backed_data_paths
    assert "papers/sample_paper.pdf" in backed_data_paths
    assert "prism/extracted.txt" in backed_data_paths

    # Secrets, passwords, tokens, logs, locks, symlinks MUST NOT be in backup
    all_backup_names = {p.name for p in backup_dir.rglob("*")}
    for forbidden in (
        "token",
        "db-password",
        ".env",
        ".env.local",
        "postgres.log",
        "arxiv.lock",
        "private.key",
        "api_token.txt",
        "escape_link",
    ):
        assert forbidden not in all_backup_names, f"{forbidden} leaked into backup!"

    # Source files untouched (backup deletes nothing)
    assert (data_dir / "artifacts" / meta["art_sha"]).is_file()
    assert (data_dir / "papers" / "sample_paper.pdf").is_file()

    # Run restore.py --check via CLI -> exits 0 and creates NOTHING
    chk = subprocess.run(
        [sys.executable, str(SCRIPTS_DIR / "restore.py"), str(backup_dir), "--check"],
        capture_output=True,
        text=True,
        check=False,
    )
    assert chk.returncode == 0, f"restore --check failed: {chk.stderr}\n{chk.stdout}"
    assert "Backup OK:" in chk.stdout
    assert not rs._db_exists(dst_db, _pg_env(), PG_BIN)

    # Run restore.py into brand-new DB and brand-new files folder via CLI (one command)
    r_res = subprocess.run(
        [
            sys.executable,
            str(SCRIPTS_DIR / "restore.py"),
            str(backup_dir),
            "--into",
            dst_db,
            "--data",
            str(data_dir),
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    assert r_res.returncode == 0, f"restore.py failed: {r_res.stderr}\n{r_res.stdout}"
    assert f"Restore succeeded into new database: {dst_db}" in r_res.stdout
    assert "To switch ATLAS to this restored copy:" in r_res.stdout

    # Verify EVERY schema's exact row was restored into dst_db
    assert _psql(dst_db, "SELECT title FROM core.artifacts WHERE title='Backup Roundtrip Artifact'") == "Backup Roundtrip Artifact"
    assert _psql(dst_db, "SELECT name FROM eval.datasets WHERE name='Backup Eval Dataset'") == "Backup Eval Dataset"
    assert _psql(dst_db, "SELECT name FROM career.skills WHERE name='Backup PyTorch Skill'") == "Backup PyTorch Skill"
    assert _psql(dst_db, "SELECT title FROM chief.tasks WHERE title='Backup Chief Task'") == "Backup Chief Task"
    assert _psql(dst_db, "SELECT title FROM content.ideas WHERE title='Backup Signal Idea'") == "Backup Signal Idea"
    assert _psql(dst_db, "SELECT name FROM build.products WHERE name='Backup Foundry Product'") == "Backup Foundry Product"
    assert _psql(dst_db, "SELECT title FROM research.papers WHERE title='Backup Prism Paper'") == "Backup Prism Paper"
    assert _psql(dst_db, "SELECT question FROM intel.decisions WHERE question='Build or reuse backup?'") == "Build or reuse backup?"

    # Verify restored files & permissions
    restored_files = data_dir / "restored" / dst_db
    assert stat.S_IMODE(restored_files.stat().st_mode) == 0o700
    assert (restored_files / "artifacts" / meta["art_sha"]).read_bytes() == (
        data_dir / "artifacts" / meta["art_sha"]
    ).read_bytes()
    assert (restored_files / "papers" / "sample_paper.pdf").read_bytes() == (
        data_dir / "papers" / "sample_paper.pdf"
    ).read_bytes()
    assert (restored_files / "prism" / "extracted.txt").read_text() == "Synthetic PRISM note\n"
    assert stat.S_IMODE((restored_files / "papers" / "sample_paper.pdf").stat().st_mode) == 0o600


# ---------------------------------------------------------------------------
# 2. Concurrent writes DURING backup -> snapshot consistency preserved!
# ---------------------------------------------------------------------------


def test_concurrent_writes_during_backup_stay_consistent(tmp_path, managed_dbs):
    src_db = managed_dbs("atlas_test_backup")
    dst_db = managed_dbs("atlas_test_restore_conc")
    _create_empty_db(src_db)
    _run_alembic(src_db, "upgrade", "head")

    data_dir = tmp_path / "data"
    data_dir.mkdir(mode=0o700)
    _seed_db(src_db, data_dir)

    stop = threading.Event()
    writes = {"count": 0, "errors": []}

    def writer():
        i = 0
        while not stop.is_set():
            i += 1
            try:
                _psql(
                    src_db,
                    f"INSERT INTO chief.tasks(title, finish_condition, status) "
                    f"VALUES ('Concurrent task {i}', 'Done', 'open');",
                )
                writes["count"] += 1
            except subprocess.CalledProcessError as exc:
                writes["errors"].append(exc.stderr or str(exc))
                break

    t = threading.Thread(target=writer, daemon=True)
    t.start()
    try:
        # Let writer land a few rows before starting backup, then keep writing throughout.
        time.sleep(0.15)
        info = bk.create_backup(
            to_dir=tmp_path / "backups", db_name=src_db, data_dir=data_dir
        )
        time.sleep(0.1)
    finally:
        stop.set()
        t.join(timeout=5)

    assert writes["errors"] == []
    assert writes["count"] >= 2, "Writer thread should have committed rows during test"

    # Restore MUST pass exact per-table row count verification against manifest!
    restored = rs.restore_backup(
        Path(info["path"]), into_name=dst_db, data_dir=data_dir
    )
    assert restored["target_db"] == dst_db
    # Source DB kept accepting writes even after snapshot was taken.
    src_tasks = int(_psql(src_db, "SELECT count(*) FROM chief.tasks;"))
    dst_tasks = int(_psql(dst_db, "SELECT count(*) FROM chief.tasks;"))
    assert 0 <= dst_tasks <= src_tasks


# ---------------------------------------------------------------------------
# 3. Damaged, truncated, missing file, wrong hash, tampered row count
# ---------------------------------------------------------------------------


def test_damaged_truncated_missing_and_wrong_hash_backups_refused(tmp_path, managed_dbs):
    src_db = managed_dbs("atlas_test_backup")
    _create_empty_db(src_db)
    _run_alembic(src_db, "upgrade", "head")
    data_dir = tmp_path / "data"
    data_dir.mkdir(mode=0o700)
    _seed_db(src_db, data_dir)
    meta = _populate_all_schemas(src_db, data_dir)

    good = Path(
        bk.create_backup(to_dir=tmp_path / "backups", db_name=src_db, data_dir=data_dir)["path"]
    )

    def copy_backup(label: str) -> Path:
        dst = tmp_path / f"mut_{label}"
        shutil.copytree(good, dst)
        return dst

    # (a) Truncated db.dump (even if manifest hash/size were updated, pg_restore read-back catches it!)
    b_trunc = copy_backup("trunc_dump")
    dump_bytes = (b_trunc / "db.dump").read_bytes()
    (b_trunc / "db.dump").write_bytes(dump_bytes[: len(dump_bytes) // 2])
    with pytest.raises(rs.RestoreError, match="hash or size"):
        rs.verify_backup(b_trunc)
    # Now update manifest size+hash to match truncated dump -> pg_restore read-back STILL catches it!
    m = json.loads((b_trunc / "manifest.json").read_text())
    tsize, tsha = bk.sha256_file(b_trunc / "db.dump")
    m["dump"]["size"] = tsize
    m["dump"]["sha256"] = tsha
    (b_trunc / "manifest.json").write_text(json.dumps(m))
    with pytest.raises(bk.BackupError, match="Dump"):
        rs.verify_backup(b_trunc)

    # (b) Wrong hash (1-byte edit of artifact file keeping identical size)
    b_hash = copy_backup("wrong_hash")
    art_file = b_hash / "files" / "artifacts" / meta["art_sha"]
    raw = bytearray(art_file.read_bytes())
    raw[0] ^= 0xFF
    art_file.write_bytes(bytes(raw))
    with pytest.raises(rs.RestoreError, match="hash or size"):
        rs.verify_backup(b_hash)

    # (c) Missing artifact file
    b_miss_art = copy_backup("missing_art")
    (b_miss_art / "files" / "artifacts" / meta["art_sha"]).unlink()
    with pytest.raises(rs.RestoreError, match="missing file"):
        rs.verify_backup(b_miss_art)

    # (d) Missing db.dump
    b_miss_dump = copy_backup("missing_dump")
    (b_miss_dump / "db.dump").unlink()
    with pytest.raises(rs.RestoreError, match="missing dump"):
        rs.verify_backup(b_miss_dump)

    # (e) Missing manifest.json & corrupted JSON manifest
    b_miss_man = copy_backup("missing_manifest")
    (b_miss_man / "manifest.json").unlink()
    with pytest.raises(rs.RestoreError, match="manifest.json is missing"):
        rs.verify_backup(b_miss_man)

    b_bad_json = copy_backup("bad_json")
    (b_bad_json / "manifest.json").write_text("{broken json")
    with pytest.raises(rs.RestoreError, match="cannot be read"):
        rs.verify_backup(b_bad_json)

    # (f) Tampered row count in manifest caught on restore!
    b_bad_count = copy_backup("bad_row_count")
    m2 = json.loads((b_bad_count / "manifest.json").read_text())
    m2["tables"]["core.artifacts"] = m2["tables"]["core.artifacts"] + 999
    (b_bad_count / "manifest.json").write_text(json.dumps(m2))
    bad_dst = managed_dbs("atlas_test_restore_badcount")
    with pytest.raises(rs.RestoreError, match="row counts do not match"):
        rs.restore_backup(b_bad_count, into_name=bad_dst, data_dir=data_dir)


# ---------------------------------------------------------------------------
# 4. Simulated disk full (ENOSPC) leaves NO partial/half backup behind
# ---------------------------------------------------------------------------


def test_existing_folder_keeps_its_permissions_and_work_copies_stay_out(tmp_path, managed_dbs):
    src_db = managed_dbs("atlas_test_backup")
    _create_empty_db(src_db)
    _run_alembic(src_db, "upgrade", "head")
    data_dir = tmp_path / "data"
    (data_dir / "wip" / "core").mkdir(parents=True)
    (data_dir / "wip" / "core" / "jobs.py").write_text("x = 1\n")
    (data_dir / "artifacts").mkdir()
    (data_dir / "artifacts" / "a").write_text("kept")
    shutil.copyfile(REPO_ROOT / ".data" / "db-password", data_dir / "db-password")
    shared = tmp_path / "Desktop"
    shared.mkdir()
    os.chmod(shared, 0o755)
    made = Path(bk.create_backup(to_dir=shared, db_name=src_db, data_dir=data_dir)["path"])
    assert shared.stat().st_mode & 0o777 == 0o755
    assert made.stat().st_mode & 0o777 == 0o700
    files = [f["data_path"] for f in json.loads((made / "manifest.json").read_text())["files"]]
    assert files == ["artifacts/a"]


def test_disk_full_simulated_leaves_no_partial_backup(tmp_path, managed_dbs, monkeypatch):
    src_db = managed_dbs("atlas_test_backup")
    _create_empty_db(src_db)
    _run_alembic(src_db, "upgrade", "head")
    data_dir = tmp_path / "data"
    data_dir.mkdir(mode=0o700)
    _seed_db(src_db, data_dir)
    _populate_all_schemas(src_db, data_dir)

    out_parent = tmp_path / "enospc_backups"

    def fail_enospc(src: Path, dst: Path):
        raise OSError(errno.ENOSPC, "No space left on device")

    monkeypatch.setattr(bk, "copy_file_0600", fail_enospc)
    with pytest.raises(OSError) as excinfo:
        bk.create_backup(to_dir=out_parent, db_name=src_db, data_dir=data_dir)
    assert excinfo.value.errno == errno.ENOSPC
    # Atomic staging guarantees ZERO .tmp-* and ZERO half-written backup folders remain!
    assert list(out_parent.iterdir()) == []


# ---------------------------------------------------------------------------
# 5. Target exists (DB & folder) and reserved DB refusal
# ---------------------------------------------------------------------------


def test_restore_refuses_existing_target_db_folder_and_reserved_names(tmp_path, managed_dbs):
    src_db = managed_dbs("atlas_test_backup")
    existing_db = managed_dbs("atlas_test_restore_exists")
    _create_empty_db(src_db)
    _run_alembic(src_db, "upgrade", "head")
    data_dir = tmp_path / "data"
    data_dir.mkdir(mode=0o700)
    _seed_db(src_db, data_dir)

    # Create existing target DB with a sentinel table to prove it is NEVER dropped or modified
    _create_empty_db(existing_db)
    _psql(existing_db, "CREATE TABLE sentinel(val text); INSERT INTO sentinel VALUES ('untouched');")

    backup_dir = Path(
        bk.create_backup(to_dir=tmp_path / "backups", db_name=src_db, data_dir=data_dir)["path"]
    )

    # Existing DB refused
    with pytest.raises(rs.RestoreError, match="already exists"):
        rs.restore_backup(backup_dir, into_name=existing_db, data_dir=data_dir)
    assert _psql(existing_db, "SELECT val FROM sentinel;") == "untouched"

    # Reserved live 'atlas' DB refused
    with pytest.raises(rs.RestoreError, match="never touches the live"):
        rs.restore_backup(backup_dir, into_name="atlas", data_dir=data_dir)

    # Existing target folder refused without modifying it
    existing_folder = tmp_path / "existing_folder"
    existing_folder.mkdir()
    (existing_folder / "keep.txt").write_text("KEEP_ME")
    unused_db = managed_dbs("atlas_test_restore_unused")
    with pytest.raises(rs.RestoreError, match="Target files folder already exists"):
        rs.restore_backup(
            backup_dir, into_name=unused_db, data_dir=data_dir, into_dir=existing_folder
        )
    assert (existing_folder / "keep.txt").read_text() == "KEEP_ME"
    assert not rs._db_exists(unused_db, _pg_env(), PG_BIN)


# ---------------------------------------------------------------------------
# 6. Older schema auto-upgrades on copy; newer schema refused
# ---------------------------------------------------------------------------


def test_older_schema_upgrades_and_newer_schema_refused(tmp_path, managed_dbs):
    src_db = managed_dbs("atlas_test_backup")
    dst_db = managed_dbs("atlas_test_restore_older")
    _create_empty_db(src_db)
    # Create DB at older revision 006 (before 007_research and 008_intel)
    _run_alembic(src_db, "upgrade", "006")

    data_dir = tmp_path / "data"
    data_dir.mkdir(mode=0o700)
    shutil.copyfile(REPO_ROOT / ".data" / "db-password", data_dir / "db-password")
    os.chmod(data_dir / "db-password", 0o600)
    _psql(
        src_db,
        "INSERT INTO core.workspaces(id, name) VALUES ('240e6276-4ed8-4821-910b-1c75c3b117a4', 'Owner');"
        "INSERT INTO build.products(name, outcome, status) VALUES ('Old Rev Product', 'Migrates cleanly', 'active');",
    )

    old_backup = Path(
        bk.create_backup(to_dir=tmp_path / "backups", db_name=src_db, data_dir=data_dir)["path"]
    )
    chk = rs.restore_backup(old_backup, check_only=True)
    assert chk["alembic_revision"] == "006"
    assert chk["code_head"] == HEAD
    assert chk["needs_upgrade"] is True

    # Restore into new DB -> verifies 006 row counts, THEN runs pending migrations up to 008!
    res = rs.restore_backup(old_backup, into_name=dst_db, data_dir=data_dir)
    assert res["alembic_before"] == "006"
    assert res["alembic_after"] == HEAD
    assert res["upgraded"] is True
    assert _psql(dst_db, "SELECT name FROM build.products;") == "Old Rev Product"
    # New tables from 007 and 008 now exist in the restored copy!
    assert _psql(dst_db, "SELECT count(*) FROM research.papers;") == "0"
    assert _psql(dst_db, "SELECT count(*) FROM intel.decisions;") == "0"
    # Source DB stayed at 006 untouched!
    assert _psql(src_db, "SELECT version_num FROM public.alembic_version;") == "006"

    # Newer / unknown schema revision MUST be refused by both --check and restore!
    newer_backup = tmp_path / "newer_backup"
    shutil.copytree(old_backup, newer_backup)
    m = json.loads((newer_backup / "manifest.json").read_text())
    m["alembic_revision"] = "999_future"
    (newer_backup / "manifest.json").write_text(json.dumps(m))
    with pytest.raises(rs.RestoreError, match="newer than or unknown"):
        rs.restore_backup(newer_backup, check_only=True)
    never_db = managed_dbs("atlas_test_restore_newer")
    with pytest.raises(rs.RestoreError, match="newer than or unknown"):
        rs.restore_backup(newer_backup, into_name=never_db, data_dir=data_dir)
    assert not rs._db_exists(never_db, _pg_env(), PG_BIN)


# ---------------------------------------------------------------------------
# 7. Path traversal, symlinks, staging folders, and static no-shell/no-pw-argv check
# ---------------------------------------------------------------------------


def test_path_tricks_in_manifest_and_staging_folder_refused(tmp_path, managed_dbs):
    src_db = managed_dbs("atlas_test_backup")
    _create_empty_db(src_db)
    _run_alembic(src_db, "upgrade", "head")
    data_dir = tmp_path / "data"
    data_dir.mkdir(mode=0o700)
    _seed_db(src_db, data_dir)

    outside = tmp_path / "secret_outside.txt"
    outside.write_text("SECRET_OUTSIDE")
    out_size, out_sha = bk.sha256_file(outside)

    good = Path(
        bk.create_backup(to_dir=tmp_path / "backups", db_name=src_db, data_dir=data_dir)["path"]
    )

    def make_trick(label: str, mutator) -> Path:
        d = tmp_path / f"trick_{label}"
        shutil.copytree(good, d)
        m = json.loads((d / "manifest.json").read_text())
        mutator(d, m)
        (d / "manifest.json").write_text(json.dumps(m))
        return d

    # 1. Traversal via '..' in manifest file path
    d1 = make_trick(
        "dotdot_path",
        lambda d, m: m["files"].append(
            {"path": "../secret_outside.txt", "data_path": "artifacts/x", "size": out_size, "sha256": out_sha}
        ),
    )
    with pytest.raises(bk.BackupError, match="traversal|escapes"):
        rs.verify_backup(d1)

    # 2. Absolute path in manifest file path
    d2 = make_trick(
        "abs_path",
        lambda d, m: m["files"].append(
            {"path": str(outside), "data_path": "artifacts/x", "size": out_size, "sha256": out_sha}
        ),
    )
    with pytest.raises(bk.BackupError, match="Absolute path"):
        rs.verify_backup(d2)

    # 3. Symlink inside backup pointing outside
    def plant_sym(d: Path, m: dict) -> None:
        (d / "files" / "artifacts").mkdir(parents=True, exist_ok=True)
        (d / "files" / "artifacts" / "sym").symlink_to(outside)
        m["files"].append(
            {"path": "files/artifacts/sym", "data_path": "artifacts/sym", "size": out_size, "sha256": out_sha}
        )

    d3 = make_trick("symlink", plant_sym)
    with pytest.raises(bk.BackupError, match="Symlink"):
        rs.verify_backup(d3)

    # 4. data_path trying to write to excluded secret or escape target folder
    def bad_data_path(d: Path, m: dict) -> None:
        (d / "files" / "artifacts").mkdir(parents=True, exist_ok=True)
        f = d / "files" / "artifacts" / "ok"
        f.write_bytes(b"abc")
        sz, sh = bk.sha256_file(f)
        m["files"].append({"path": "files/artifacts/ok", "data_path": "../token", "size": sz, "sha256": sh})

    d4 = make_trick("data_dotdot", bad_data_path)
    with pytest.raises(bk.BackupError, match="traversal|Unsafe"):
        rs.verify_backup(d4)

    def secret_data_path(d: Path, m: dict) -> None:
        (d / "files" / "artifacts").mkdir(parents=True, exist_ok=True)
        f = d / "files" / "artifacts" / "ok"
        f.write_bytes(b"abc")
        sz, sh = bk.sha256_file(f)
        m["files"].append({"path": "files/artifacts/ok", "data_path": "artifacts/.env", "size": sz, "sha256": sh})

    d5 = make_trick("data_env", secret_data_path)
    with pytest.raises(rs.RestoreError, match="unsafe or excluded"):
        rs.verify_backup(d5)

    # 5. Dump path traversal
    d6 = make_trick("dump_dotdot", lambda d, m: m["dump"].update({"path": "../db.dump"}))
    with pytest.raises(bk.BackupError, match="traversal|escapes"):
        rs.verify_backup(d6)

    # 6. Temporary staging folder (.tmp-*) refused directly
    tmp_named = tmp_path / ".tmp-atlas-backup-incomplete"
    shutil.copytree(good, tmp_named)
    with pytest.raises(rs.RestoreError, match="temporary staging folder"):
        rs.verify_backup(tmp_named)


def test_scripts_never_use_shell_true_or_os_system():
    for script in (SCRIPTS_DIR / "backup.py", SCRIPTS_DIR / "restore.py"):
        tree = ast.parse(script.read_text(encoding="utf-8"), filename=str(script))
        for node in ast.walk(tree):
            if isinstance(node, ast.Call):
                if isinstance(node.func, ast.Attribute) and node.func.attr in ("system", "popen"):
                    pytest.fail(f"{script.name} calls os.{node.func.attr}")
                for kw in node.keywords:
                    if kw.arg == "shell" and isinstance(kw.value, ast.Constant) and kw.value.value:
                        pytest.fail(f"{script.name} uses shell=True")


# ---------------------------------------------------------------------------
# 9. Legacy plain .dump files remain readable (restore into new DB, no files/manifest)
# ---------------------------------------------------------------------------


def test_legacy_plain_dump_check_restore_upgrade_and_guards(tmp_path, managed_dbs):
    src_db = managed_dbs("atlas_test_backup")
    dst_db = managed_dbs("atlas_test_restore_legacy")
    _create_empty_db(src_db)
    _run_alembic(src_db, "upgrade", "006")

    data_dir = tmp_path / "data"
    data_dir.mkdir(mode=0o700)
    shutil.copyfile(REPO_ROOT / ".data" / "db-password", data_dir / "db-password")
    os.chmod(data_dir / "db-password", 0o600)

    _psql(
        src_db,
        "INSERT INTO core.workspaces(id, name) "
        "VALUES ('240e6276-4ed8-4821-910b-1c75c3b117a4', 'Legacy Dump Workspace') "
        "ON CONFLICT DO NOTHING; "
        "INSERT INTO build.products(name, outcome, status) "
        "VALUES ('Legacy Dump Product', 'Restored from plain .dump', 'active');",
    )

    legacy_dump = tmp_path / "atlas-before-phase4.dump"
    subprocess.run(
        [str(PG_BIN / "pg_dump"), "-Fc", "-f", str(legacy_dump), src_db],
        env=_pg_env(),
        check=True,
        capture_output=True,
    )

    # --check via CLI succeeds, makes no DB changes, and notes no files and no manifest
    chk = subprocess.run(
        [str(SCRIPTS_DIR / "restore.py"), str(legacy_dump), "--check"],
        capture_output=True,
        text=True,
        check=False,
    )
    assert chk.returncode == 0, f"legacy --check failed: {chk.stderr}\n{chk.stdout}"
    assert "no files and no manifest" in chk.stdout.lower()
    assert "006" in chk.stdout

    # Restore via CLI into a NEW database -> upgrades 006 -> head, prints no files/no manifest
    res = subprocess.run(
        [
            str(SCRIPTS_DIR / "restore.py"),
            str(legacy_dump),
            "--into",
            dst_db,
            "--data",
            str(data_dir),
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    assert res.returncode == 0, f"legacy restore failed: {res.stderr}\n{res.stdout}"
    assert dst_db in res.stdout
    assert "no files and no manifest" in res.stdout.lower()
    assert f"006 -> {HEAD}" in res.stdout
    assert not (data_dir / "restored" / dst_db).exists()

    # Data survived AND pending migrations ran
    assert _psql(dst_db, "SELECT name FROM build.products;") == "Legacy Dump Product"
    assert _psql(dst_db, "SELECT version_num FROM public.alembic_version;") == HEAD
    assert int(_psql(dst_db, "SELECT count(*) FROM intel.decisions;")) == 0

    # Refuses reserved target DB ('atlas') and existing target DB
    with pytest.raises(rs.RestoreError, match="Refused target database"):
        rs.restore_backup(legacy_dump, into_name="atlas", data_dir=data_dir)
    with pytest.raises(rs.RestoreError, match="already exists"):
        rs.restore_backup(legacy_dump, into_name=dst_db, data_dir=data_dir)

    # Corrupted/truncated legacy .dump is refused
    bad_dump = tmp_path / "corrupt.dump"
    bad_dump.write_bytes(legacy_dump.read_bytes()[:64])
    with pytest.raises(bk.BackupError, match="Dump table-of-contents check failed|Damaged or unreadable"):
        rs.verify_backup(bad_dump)

    # Non-.dump regular file is refused
    not_dump = tmp_path / "notes.txt"
    not_dump.write_text("not a dump")
    with pytest.raises(rs.RestoreError, match="Unsupported backup file"):
        rs.verify_backup(not_dump)

    # Legacy .dump from a newer/unknown schema revision is refused BEFORE creating any DB
    future_db = managed_dbs("atlas_test_backup_future")
    _create_empty_db(future_db)
    _run_alembic(future_db, "upgrade", "head")
    _psql(future_db, "UPDATE public.alembic_version SET version_num = '999_future';")
    future_dump = tmp_path / "future.dump"
    subprocess.run(
        [str(PG_BIN / "pg_dump"), "-Fc", "-f", str(future_dump), future_db],
        env=_pg_env(),
        check=True,
        capture_output=True,
    )
    with pytest.raises(rs.RestoreError, match="newer than or unknown"):
        rs.verify_backup(future_dump)
    with pytest.raises(rs.RestoreError, match="newer than or unknown"):
        rs.restore_backup(
            future_dump, into_name="atlas_test_restore_should_not_exist", data_dir=data_dir
        )
    assert not rs._db_exists("atlas_test_restore_should_not_exist", _pg_env(), PG_BIN)


# ---------------------------------------------------------------------------
# 10. scripts/db.sh backup & restore delegate to scripts/backup.py & restore.py
# ---------------------------------------------------------------------------


def test_db_sh_delegates_to_new_scripts_and_never_replaces_live_db(tmp_path, managed_dbs):
    db_sh = (SCRIPTS_DIR / "db.sh").read_text(encoding="utf-8")
    assert "--clean" not in db_sh
    assert "Replace the atlas database" not in db_sh
    assert "scripts/backup.py" in db_sh
    assert "scripts/restore.py" in db_sh

    src_db = managed_dbs("atlas_test_backup")
    dst_db = managed_dbs("atlas_test_restore_dbsh")
    dst_legacy = managed_dbs("atlas_test_restore_dbsh_legacy")
    _create_empty_db(src_db)
    _run_alembic(src_db, "upgrade", "head")

    data_dir = tmp_path / "data"
    data_dir.mkdir(mode=0o700)
    _seed_db(src_db, data_dir)
    meta = _populate_all_schemas(src_db, data_dir)

    out_parent = tmp_path / "dbsh_backups"
    env = dict(os.environ)
    env["ATLAS_DB"] = src_db
    env["ATLAS_DATA"] = str(data_dir)

    # 1. scripts/db.sh backup FOLDER (positional path compatibility)
    bk_res = subprocess.run(
        [str(SCRIPTS_DIR / "db.sh"), "backup", str(out_parent)],
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    assert bk_res.returncode == 0, f"db.sh backup failed: {bk_res.stderr}\n{bk_res.stdout}"
    backups = sorted(out_parent.iterdir())
    assert len(backups) == 1
    bdir = backups[0]
    assert (bdir / "manifest.json").is_file()
    assert (bdir / "files" / "artifacts" / meta["art_sha"]).is_file()

    # 2. scripts/db.sh restore BACKUP --check
    chk_res = subprocess.run(
        [str(SCRIPTS_DIR / "db.sh"), "restore", str(bdir), "--check"],
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    assert chk_res.returncode == 0, f"db.sh restore --check failed: {chk_res.stderr}\n{chk_res.stdout}"
    assert "Backup OK:" in chk_res.stdout

    # 3. scripts/db.sh restore BACKUP --into NEW_DB
    rs_res = subprocess.run(
        [str(SCRIPTS_DIR / "db.sh"), "restore", str(bdir), "--into", dst_db],
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    assert rs_res.returncode == 0, f"db.sh restore failed: {rs_res.stderr}\n{rs_res.stdout}"
    assert _psql(dst_db, "SELECT title FROM research.papers;") == "Backup Prism Paper"
    assert (data_dir / "restored" / dst_db / "artifacts" / meta["art_sha"]).is_file()

    # 4. scripts/db.sh restore LEGACY.dump --into NEW_DB
    legacy_dump = tmp_path / "legacy_via_dbsh.dump"
    shutil.copyfile(bdir / "db.dump", legacy_dump)
    leg_res = subprocess.run(
        [str(SCRIPTS_DIR / "db.sh"), "restore", str(legacy_dump), "--into", dst_legacy],
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    assert leg_res.returncode == 0, f"db.sh restore legacy failed: {leg_res.stderr}\n{leg_res.stdout}"
    assert "no files and no manifest" in leg_res.stdout.lower()
    assert _psql(dst_legacy, "SELECT title FROM research.papers;") == "Backup Prism Paper"
