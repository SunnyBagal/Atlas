"""Read a selected working tree through pinned, no-follow directory descriptors.

Git sees only a disposable index, a synthetic HEAD and temporary ignore rules.
It never opens the original repo, its configuration, attributes or object store.
"""

import hashlib
import os
import re
import stat
import subprocess
import tempfile
import zlib
from collections import Counter
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from typing import Any

from atlas.core import secrets
from atlas.core.db import DATA

MAX_SIZE = 1 << 20
MAX_FILES = 12000
MAX_TOTAL = 48 << 20
OID = re.compile(r"[0-9a-f]{40}")
LANG = {
    ".py": "Python",
    ".js": "JavaScript",
    ".jsx": "JavaScript",
    ".ts": "TypeScript",
    ".tsx": "TypeScript",
    ".md": "Markdown",
    ".css": "CSS",
    ".html": "HTML",
    ".rb": "Ruby",
    ".rs": "Rust",
    ".go": "Go",
    ".swift": "Swift",
    ".cpp": "C++",
    ".c": "C",
    ".java": "Java",
    ".kt": "Kotlin",
    ".sql": "SQL",
    ".yml": "YAML",
    ".yaml": "YAML",
    ".json": "JSON",
    ".toml": "TOML",
}
FLAGS = os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC | os.O_NONBLOCK


class UnsafeRepo(ValueError):
    """No paths, config or subprocess output in diagnostics."""


class Excluded(UnsafeRepo):
    def __init__(self, kind: str):
        self.kind = kind
        super().__init__("File unavailable")


def safe_relative(path: str) -> bool:
    return bool(
        path
        and len(path) <= 1024
        and path.isprintable()
        and "\\" not in path
        and ":" not in path
        and all(
            p not in ("", ".", "..") and p.casefold() != ".git" for p in path.split("/")
        )
    )


# Ordinary source and documentation often describe authentication or keys.
# Apply content screening to them, and conservative name checks to data files.
SOURCE_SUFFIXES = (set(LANG) - {".toml", ".yml", ".yaml", ".json"}) | {
    ".pyi",
    ".pyw",
    ".mjs",
    ".cjs",
    ".mts",
    ".cts",
    ".vue",
    ".svelte",
    ".sass",
    ".scss",
    ".less",
    ".html",
    ".htm",
    ".mdx",
    ".markdown",
    ".rst",
    ".h",
    ".hpp",
    ".cc",
    ".cs",
    ".kt",
    ".kts",
    ".scala",
    ".dart",
    ".sh",
    ".bash",
    ".zsh",
    ".lua",
    ".ex",
    ".exs",
    ".php",
    ".pl",
    ".m",
    ".mm",
    ".r",
    ".hs",
    ".clj",
    ".elm",
    ".zig",
    ".jl",
    ".fs",
}


def private_name(path: str) -> bool:
    source = PurePosixPath(path).suffix.casefold() in SOURCE_SUFFIXES
    for name in path.casefold().split("/"):
        if name.endswith((".env", ".envrc")) or ".env." in name or ".envrc." in name:
            return True
        if name.startswith(
            (".env", "id_rsa", "id_ed25519", "id_ecdsa", "id_dsa")
        ) or name in {
            ".ssh",
            ".aws",
            ".netrc",
            ".npmrc",
            ".pypirc",
            ".gnupg",
            "authorized_keys",
            ".git-credentials",
            "known_hosts",
            "private",
        }:
            return True
        if not source and (
            re.search(
                r"(credential|token|password|passwd|secret|api[-_.]?key|private[-_.]?key|certificat|keychain|keystore)",
                name,
            )
            # "creds" is in no ordinary word, "cred" is ("sacred", "credits").
            or re.search(
                r"creds|(^|[._-])cred([._-]|$)|(service|svc)[-_. ]?acc(oun)?ts?(?!ing|ant)",
                name,
            )
            or re.search(
                r"(^|[._-])(keys?|certs?|pem|asc|pub|crt|csr|der|cer|p12|pfx|jks|kdbx|gpg|p8|p7b|p7c|ovpn)([._-]|$)",
                name,
            )
        ):
            return True
    return bool(secrets.scan(path))


def checked_path(value: str) -> Path:
    home = Path.home().resolve()
    root = Path(value)
    if (
        not root.is_absolute()
        or not root.is_relative_to(home)
        or root == home
        or not value.isprintable()
        or root.is_relative_to(DATA.resolve())
    ):
        raise UnsafeRepo
    if (
        any(part.startswith(".") for part in root.relative_to(home).parts)
        or ".." in root.parts
    ):
        raise UnsafeRepo
    return root


@contextmanager
def directory(root: int, parts: tuple[str, ...]) -> Iterator[int]:
    fd = os.dup(root)
    try:
        for part in parts:
            if part in ("", ".", "..") or "/" in part:
                raise UnsafeRepo
            new = os.open(part, FLAGS | os.O_DIRECTORY, dir_fd=fd)
            os.close(fd)
            fd = new
        yield fd
    finally:
        os.close(fd)


@contextmanager
def opened(
    value: str, identity: tuple[int, int] | None = None
) -> Iterator[tuple[int, int]]:
    root = checked_path(value)
    base = os.open("/", FLAGS | os.O_DIRECTORY)
    try:
        with directory(base, root.parts[1:]) as work, directory(work, (".git",)) as git:
            s = os.fstat(work)
            if identity and identity != (s.st_dev, s.st_ino):
                raise UnsafeRepo
            with directory(git, ("objects",)), directory(git, ("refs",)):
                yield work, git
                # A pinned FD can survive a rename. Do not publish data from a
                # folder or admin directory that disappeared during the read.
                with (
                    directory(base, root.parts[1:]) as current,
                    directory(current, (".git",)) as admin,
                ):
                    if not os.path.samestat(
                        s, os.fstat(current)
                    ) or not os.path.samestat(os.fstat(git), os.fstat(admin)):
                        raise UnsafeRepo
    finally:
        os.close(base)


def read(root: int, path: str, limit: int, optional: bool = False) -> bytes | None:
    *parents, leaf = path.split("/")
    if leaf in ("", ".", ".."):
        raise UnsafeRepo
    try:
        with directory(root, tuple(parents)) as parent:
            info = os.stat(leaf, dir_fd=parent, follow_symlinks=False)
            if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
                raise Excluded("outside")
            fd = os.open(leaf, FLAGS, dir_fd=parent)
            with os.fdopen(fd, "rb") as stream:
                check = os.fstat(fd)
                if (
                    (info.st_ino, info.st_dev) != (check.st_ino, check.st_dev)
                    or not stat.S_ISREG(check.st_mode)
                    or check.st_nlink != 1
                ):
                    raise Excluded("outside")
                if check.st_size > limit:
                    raise Excluded("too_large")
                data = stream.read(limit + 1)
                if len(data) > limit:
                    raise Excluded("too_large")
                return data
    except FileNotFoundError:
        if optional:
            return None
        raise


def head(git: int) -> tuple[str | None, str | None]:
    raw = (read(git, "HEAD", 1024) or b"").decode().rstrip("\n")
    if OID.fullmatch(raw):
        return raw, None
    prefix = "ref: refs/heads/"
    if not raw.startswith(prefix):
        raise UnsafeRepo
    branch = raw[len(prefix) :]
    if (
        not safe_relative(branch)
        or ".." in branch
        or any(c in branch for c in " ~^?*[")
    ):
        raise UnsafeRepo
    ref = "refs/heads/" + branch
    value = read(git, ref, 128, True)
    if value is None:
        for line in (read(git, "packed-refs", 4 << 20, True) or b"").splitlines():
            if line.endswith(b" " + ref.encode()):
                value = line.split(b" ")[0]
                break
    sha = value.decode().strip() if value is not None else None
    if sha is not None and not OID.fullmatch(sha):
        raise UnsafeRepo
    return sha, None if secrets.scan(branch) else branch


def identify(path: str) -> tuple[int, int]:
    with opened(path) as (work, git):
        head(git)
        info = os.fstat(work)
        return info.st_dev, info.st_ino


def commit_tree(git: int, oid: str) -> str | None:
    # A packed or inaccessible object is unknown, not proof of a commit.
    if not OID.fullmatch(oid):
        return None
    data = read(git, "objects/" + oid[:2] + "/" + oid[2:], MAX_SIZE, True)
    if not data:
        return None
    dec = zlib.decompressobj()
    raw = dec.decompress(data, MAX_SIZE)
    if not dec.eof or hashlib.sha1(raw, usedforsecurity=False).hexdigest() != oid:
        return None
    matched = re.match(rb"commit [0-9]+\x00tree ([a-f0-9]{40})\n", raw)
    return matched[1].decode() if matched else None


def known(repo: dict[str, Any], oid: str) -> bool | None:
    try:
        with opened(repo["path"], (repo["device"], repo["inode"])) as (_, git):
            if not OID.fullmatch(oid):
                return None
            if commit_tree(git, oid):
                return True
            with (
                directory(git, ("objects", "pack")) as pack,
                os.scandir(pack) as entries,
            ):
                if any(e.name.endswith(".pack") for e in entries):
                    return None
            return False
    except (OSError, UnsafeRepo, zlib.error):
        return None


def command(folder: Path, args: tuple[str, ...], data: bytes = b"") -> bytes:
    env = {
        "PATH": "/usr/bin:/bin",
        "HOME": str(folder),
        "LC_ALL": "C",
        "GIT_CONFIG_NOSYSTEM": "1",
        "GIT_CONFIG_GLOBAL": "/dev/null",
        "GIT_ATTR_NOSYSTEM": "1",
        "GIT_TERMINAL_PROMPT": "0",
        "GIT_OPTIONAL_LOCKS": "0",
        "GIT_NO_REPLACE_OBJECTS": "1",
        "GIT_PAGER": "cat",
        "GIT_DIR": str(folder / ".git"),
        "GIT_WORK_TREE": str(folder),
    }
    cmd = [
        "/usr/bin/git",
        "--no-pager",
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "core.fsmonitor=false",
        "-c",
        "core.untrackedCache=false",
        "-c",
        "core.attributesFile=/dev/null",
        "-c",
        "diff.external=",
        "-c",
        "credential.helper=",
        *args,
    ]
    with tempfile.TemporaryFile() as output:
        result = subprocess.run(
            cmd,
            cwd=folder,
            env=env,
            input=data,
            stdout=output,
            stderr=subprocess.DEVNULL,
            timeout=5,
            check=False,
        )
        if result.returncode and not (
            args[0] == "check-ignore" and result.returncode == 1
        ):
            raise UnsafeRepo
        if output.tell() > 16 << 20:
            raise UnsafeRepo
        output.seek(0)
        return output.read()


@dataclass(frozen=True)
class Tracked:
    path: str
    oid: str
    mode: str


@dataclass
class Catalog:
    tracked: dict[str, Tracked]
    ignored: set[str]
    index_hash: str
    staged_tree: str | None
    outside: int
    remaining: int = MAX_TOTAL


def catalog(work: int, git: int) -> Catalog:
    idx = read(git, "index", 8 << 20, True)
    if idx is None:
        if head(git)[0]:
            raise UnsafeRepo
        return Catalog({}, set(), "", None, 0)
    if idx[:4] != b"DIRC" or int.from_bytes(idx[8:12], "big") > MAX_FILES:
        raise UnsafeRepo
    with tempfile.TemporaryDirectory(prefix="atlas-index-") as tmp:
        root = Path(tmp)
        admin = root / ".git"
        for d in ("objects", "refs", "info"):
            (admin / d).mkdir(parents=True)
        (admin / "HEAD").write_text("ref: refs/heads/atlas\n")
        (admin / "index").write_bytes(idx)
        stream = command(root, ("ls-files", "--stage", "-z", "--"))
        files: dict[str, Tracked] = {}
        outside = 0
        directories = {PurePosixPath(".")}
        for entry in stream.split(b"\0"):
            if not entry:
                continue
            meta, raw = entry.split(b"\t", 1)
            mode, oid, stage = meta.decode().split()
            if stage != "0":
                raise UnsafeRepo
            try:
                path = raw.decode()
            except UnicodeError:
                outside += 1
                continue
            if (
                mode not in ("100644", "100755")
                or not safe_relative(path)
                or any(part.casefold() in (".git", ".data") for part in path.split("/"))
            ):
                outside += 1
                continue
            files[path] = Tracked(path, oid, mode)
            directories.update(PurePosixPath(path).parents)
            if len(directories) > MAX_FILES:
                raise UnsafeRepo
        ignored: set[str] = set()
        budget = MAX_SIZE
        for directory_path in sorted(directories):
            rel = str(directory_path / ".gitignore")
            try:
                rules = read(work, rel, min(128 << 10, budget), True)
            except (NotADirectoryError, Excluded, OSError):
                # Never proceed into a directory whose ignore rules cannot be trusted.
                if rel == ".gitignore":
                    raise UnsafeRepo
                ignored.update(
                    p for p in files if p.startswith(str(directory_path) + "/")
                )
                continue
            if rules:
                budget -= len(rules)
                (root / rel).parent.mkdir(parents=True, exist_ok=True)
                (root / rel).write_bytes(rules)
        local = read(git, "info/exclude", 128 << 10, True)
        if local:
            (admin / "info/exclude").write_bytes(local)
        if files:
            paths = b"".join(p.encode() + b"\0" for p in files)
            output = command(
                root, ("check-ignore", "--no-index", "-z", "--stdin"), paths
            )
            ignored.update(p.decode() for p in output.split(b"\0") if p)
        tree = command(root, ("write-tree", "--missing-ok")).decode().strip()
        return Catalog(
            files, ignored, hashlib.sha256(stream).hexdigest(), tree, outside
        )


def contents(work: int, cat: Catalog, path: str) -> tuple[bytes, str]:
    if not safe_relative(path) or path not in cat.tracked:
        raise Excluded("outside")
    if private_name(path):
        raise Excluded("secret")
    if path in cat.ignored:
        raise Excluded("ignored")
    try:
        data = read(work, path, MAX_SIZE)
    except OSError:
        raise Excluded("outside") from None
    if data is None:
        raise Excluded("outside")
    # Charge skipped binary and sensitive files to the same per-read budget.
    cat.remaining -= len(data)
    if cat.remaining < 0:
        raise UnsafeRepo
    if b"\x00" in data:
        raise Excluded("binary")
    try:
        text = data.decode()
    except UnicodeError:
        raise Excluded("binary") from None
    # Reject dense findings early. Still scan the full text across boundaries.
    if len(text) > 16384 and any(
        secrets.scan(text[i : i + 16384]) for i in range(0, len(text), 16384)
    ):
        raise Excluded("secret")
    if secrets.scan(text):
        raise Excluded("secret")
    return data, text


def metadata(path: str, data: bytes) -> dict[str, Any]:
    return {
        "path": path,
        "language": LANG.get(Path(path).suffix.lower()),
        "size": len(data),
        "sha256": hashlib.sha256(data).hexdigest(),
    }


def scan(repo: dict[str, Any]) -> dict[str, Any]:
    with opened(repo["path"], (repo["device"], repo["inode"])) as (work, git):
        sha, branch = head(git)
        cat = catalog(work, git)
        files = []
        skipped = {
            "secret": 0,
            "ignored": 0,
            "outside": cat.outside,
            "too_large": 0,
            "binary": 0,
        }
        dirty: bool | None = None
        if sha:
            tree = commit_tree(git, sha)
            if tree:
                dirty = tree != cat.staged_tree
        elif cat.tracked:
            dirty = True
        for path, item in cat.tracked.items():
            try:
                data, _ = contents(work, cat, path)
            except Excluded as e:
                skipped[e.kind] += 1
                continue
            blob = hashlib.sha1(
                f"blob {len(data)}\0".encode() + data, usedforsecurity=False
            ).hexdigest()
            if blob != item.oid:
                dirty = True
            files.append(metadata(path, data))
        if not dirty and any(skipped.values()):
            dirty = None
        if head(git) != (sha, branch):
            raise UnsafeRepo
        return {
            "head": sha,
            "branch": branch,
            "dirty": dirty,
            "index_hash": cat.index_hash,
            "entries": files,
            "skipped": skipped,
            "languages": dict(Counter(f["language"] for f in files if f["language"])),
        }


def inspect(
    repo: dict[str, Any], paths: list[str], lines: bool = False
) -> tuple[bool, dict[str, dict[str, Any]]]:
    """Check only listed paths, never use this to browse untracked files."""
    with opened(repo["path"], (repo["device"], repo["inode"])) as (work, git):
        sha, _ = head(git)
        cat = catalog(work, git)
        results = {}
        for path in paths:
            try:
                data, text = contents(work, cat, path)
            except Excluded:
                continue
            results[path] = metadata(path, data)
            if lines:
                results[path]["text"] = text
        if head(git)[0] != sha:
            raise UnsafeRepo
        return sha != repo["head"] or cat.index_hash != repo["index_hash"], results
