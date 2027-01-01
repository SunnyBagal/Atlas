"""Synthetic repositories only. Git fixture creation finishes before hostile settings."""

import os
import subprocess
from pathlib import Path

import pytest

from atlas.agents.foundry import repository as repo


def git(root: Path, *args: str) -> str:
    env = {
        "HOME": str(root.parent),
        "GIT_CONFIG_NOSYSTEM": "1",
        "GIT_CONFIG_GLOBAL": "/dev/null",
        "PATH": "/usr/bin:/bin",
    }
    return (
        subprocess.run(
            ["/usr/bin/git", *args],
            env=env,
            cwd=root,
            check=True,
            capture_output=True,
            timeout=5,
        )
        .stdout.decode()
        .strip()
    )


@pytest.fixture
def synthetic(tmp_path, monkeypatch):
    return make_synthetic(tmp_path, monkeypatch)


def make_synthetic(tmp_path, monkeypatch):
    monkeypatch.setenv("HOME", str(tmp_path.resolve()))
    root = tmp_path.resolve() / "fixture"
    root.mkdir()
    git(root, "init", "-q")
    (root / "src").mkdir()
    (root / "src/main.py").write_text("one\ntwo\nthree\n")
    (root / "x").write_text("hello")
    git(root, "add", "--", "src/main.py", "x")
    dev, ino = repo.identify(str(root))
    return root, {"path": str(root), "device": dev, "inode": ino}


def test_isolated_index(synthetic):
    root, record = synthetic
    for name, value in [
        (".env.production", "opaque"),
        ("credentials.txt", "x"),
        ("a.pem", "foo"),
        ("readme", "token = 'Aa92Bb97Cc66'"),
        ("picture", b"a\0"),
        ("too_big", "x" * (repo.MAX_SIZE + 1)),
        ("ignored.py", "secret"),
        ("weird\nname", "x"),
        ("contact", "test@example.org"),
    ]:
        (root / name).write_bytes(
            value if isinstance(value, bytes) else str(value).encode()
        )
    (root / "link").symlink_to(root.parent)
    (root / ".gitignore").write_text("ignored.py\n")
    git(root, "add", "-f", "--", ".")
    git(
        root,
        "update-index",
        "--add",
        "--cacheinfo",
        "160000," + "a" * 40 + ",submodule",
    )
    (root / "not-tracked").write_text("opaque")
    marker = root.parent / "MARKER"
    program = root / "marker.sh"
    program.write_text(f'#!/bin/sh\ntouch "{marker}"\n')
    program.chmod(0o700)
    (root / ".gitattributes").write_text("* filter=bad diff=bad\n")
    (root / ".git/hooks/pre-commit").symlink_to(program)
    (root / ".git/config").write_text(f"""[core]
    fsmonitor = {program}
    hooksPath = {root}
    pager = {program}
[alias]
    ls-files = !{program}
[filter "bad"]
    clean = {program}
    smudge = {program}
[diff "bad"]
    textconv = {program}
[diff]
    external = {program}
[credential]
    helper = !{program}
""")
    result = repo.scan(record)
    assert {f["path"] for f in result["entries"]} == {"src/main.py", "x", ".gitignore"}
    assert result["skipped"] == {
        "outside": 3,
        "secret": 5,
        "binary": 1,
        "ignored": 1,
        "too_large": 1,
    }
    assert not marker.exists()
    assert not repo.inspect(
        record | result, ["not-tracked", "../MARKER", "link", "ignored.py"], True
    )[1]


def test_live_path_rechecks(synthetic):
    root, record = synthetic
    snapshot = record | repo.scan(record)
    file = root / "src/main.py"
    for bad in [
        "../x",
        "src/../x",
        "/etc/passwd",
        ".git/config",
        "src\\main.py",
        "..",
        "src/\x00name",
    ]:
        assert not repo.safe_relative(bad)
    file.write_text("api_key = 'b56SS927eeYr'\n")
    assert not repo.inspect(snapshot, ["src/main.py"], True)[1]
    (root / "src").rename(root.parent / "away")
    (root / "src").symlink_to(root.parent / "away")
    assert not repo.inspect(snapshot, ["src/main.py"], True)[1]
    (root / ".git").rename(root / "other")
    (root / ".git").write_text("gitdir: other\n")
    with pytest.raises((OSError, repo.UnsafeRepo)):
        repo.scan(record)


def test_root_limits(synthetic):
    root, record = synthetic
    other = root.parent / "linked"
    other.symlink_to(root)
    for bad in [
        root.parent,
        root.parent.parent,
        other,
        root / ".git",
        root / "..",
        Path("relative"),
    ]:
        with pytest.raises((OSError, repo.UnsafeRepo)):
            repo.identify(str(bad))
    root.rename(root.parent / "moved")
    root.mkdir()
    git(root, "init", "-q")
    with pytest.raises(repo.UnsafeRepo):
        repo.scan(record)


def test_hardlink_and_fifo(synthetic):
    root, record = synthetic
    os.link(root / "x", root.parent / "duplicate")
    (root / "src/main.py").unlink()
    os.mkfifo(root / "src/main.py")
    assert repo.scan(record)["skipped"]["outside"] == 2


def test_excluded_bytes_count_toward_scan_limit(synthetic, monkeypatch):
    root, record = synthetic
    (root / "src/main.py").write_bytes(b"\x00" * 40)
    monkeypatch.setattr(repo, "MAX_SIZE", 50)
    original = repo.catalog

    def bounded(work, git):
        cat = original(work, git)
        cat.remaining = 41
        return cat

    monkeypatch.setattr(repo, "catalog", bounded)
    with pytest.raises(repo.UnsafeRepo):
        repo.scan(record)


def test_loose_object_identity_and_head_change(synthetic):
    import hashlib
    import zlib

    root, record = synthetic
    snapshot = record | repo.scan(record)
    payload = b"tree " + b"a" * 40 + b"\n\nSynthetic fixture\n"
    raw = b"commit " + str(len(payload)).encode() + b"\0" + payload
    oid = hashlib.sha1(raw, usedforsecurity=False).hexdigest()
    obj = root / ".git" / "objects" / oid[:2] / oid[2:]
    obj.parent.mkdir(exist_ok=True)
    obj.write_bytes(zlib.compress(raw))
    assert repo.known(record, oid) is True
    (root / ".git/HEAD").write_text(oid + "\n")
    assert repo.inspect(snapshot, ["x"])[0]
    obj.write_bytes(zlib.compress(raw + b"changed"))
    assert repo.known(record, oid) is not True


def test_source_names_are_not_credentials(synthetic):
    root, record = synthetic
    source = [
        "src/tokenizer.py",
        "design-tokens.css",
        "password_reset.py",
        "keys.py",
        "certificates/list.md",
    ]
    data = [
        "token.json",
        "credentials.json",
        "secrets.yaml",
        "api.pem",
        "api.key",
        ".env.py",
        "token",
        "password.cfg",
        "credentials.ini",
        "src/tokenizer_secret.py",
    ]
    for name in source + data:
        file = root / name
        file.parent.mkdir(exist_ok=True)
        file.write_text("token = 'a92B1w3ogfp8'" if name == data[-1] else "synthetic")
    git(root, "add", "-f", "--", ".")
    result = repo.scan(record)
    assert {e["path"] for e in result["entries"]} == set(source) | {"src/main.py", "x"}
    assert result["skipped"]["secret"] == len(data)


@pytest.mark.parametrize(
    "name",
    [
        "creds.json",
        "aws_creds.yaml",
        "service-account.json",
        "AWS_CREDS.YAML",
        "awsCreds.json",
        "creds",
        "config/prod.creds.toml",
        "cred.json",
        "creds/data.json",
        "serviceAccountKey.json",
        "gcp_service_account_prod.json",
        "service-accounts/ci.json",
        "svc-acct.yaml",
    ],
)
def test_credential_files_are_private(name):
    assert repo.private_name(name)


@pytest.mark.parametrize(
    "name",
    [
        "credits.py",
        "sacred.md",
        "service.py",
        "credits.json",
        "sacred.json",
        "incredible.yaml",
        "service.json",
        "services/accounts.json",
        "account.yaml",
        "customer-service-accounting.json",
        "docs/accredited.toml",
    ],
)
def test_ordinary_names_are_not_private(name):
    assert not repo.private_name(name)


def test_credential_files_never_indexed_or_read(synthetic):
    root, record = synthetic
    private = ["creds.json", "aws_creds.yaml", "service-account.json"]
    ordinary = ["credits.py", "sacred.md", "service.py"]
    for name in private + ordinary:
        (root / name).write_text("synthetic ordinary value")
    git(root, "add", "-f", "--", ".")
    snapshot = repo.scan(record)
    assert snapshot["skipped"]["secret"] == len(private)
    assert {f["path"] for f in snapshot["entries"]} == {"src/main.py", "x", *ordinary}
    assert not repo.inspect(record | snapshot, private, True)[1]


def test_folder_disappears_mid_scan(synthetic, monkeypatch):
    root, record = synthetic
    original = repo.catalog

    def moving(work, git):
        cat = original(work, git)
        root.rename(root.parent / "moved")
        return cat

    monkeypatch.setattr(repo, "catalog", moving)
    with pytest.raises((OSError, repo.UnsafeRepo)):
        repo.scan(record)


def test_environment_suffixes_never_indexed_or_read(synthetic):
    root, record = synthetic
    paths = [
        "prod.env",
        "config/local.env",
        "TEST.ENVRC",
        "app.env.production",
        "app.eNv.DEV.py",
        "config/local.envrc",
        "app.envrc.local",
        ".env.test",
    ]
    for name in paths:
        file = root / name
        file.parent.mkdir(exist_ok=True)
        file.write_text("synthetic ordinary value")
    git(root, "add", "-f", "--", ".")
    snapshot = repo.scan(record)
    assert snapshot["skipped"]["secret"] == len(paths)
    assert {f["path"] for f in snapshot["entries"]} == {"src/main.py", "x"}
    assert not repo.inspect(record | snapshot, paths, True)[1]
