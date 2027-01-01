"""Deliberate breaks for T-501. Each one must make a test fail. Works on a private copy.

Usage: python T-501-breaks.py <root that holds apps/api> <database>[,<database>...] [part of a name]
Each database runs its own share at the same time. It must be at 009 and is emptied.
"""

import os
import shutil
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

LOOM = "src/atlas/agents/loom/"
RULES = "tests/test_loom_rules.py"
API = "tests/test_loom.py "
# name, file, old text, new text, tests
BREAKS = [
    (
        "parallel time counted twice",
        LOOM + "trace.py",
        'kind = next((k for k in KINDS if k in kinds), "unknown")\n        total[kind] = (total[kind] or 0) + b - a',
        'for kind in kinds or {"unknown"}:\n            total[kind] = (total[kind] or 0) + b - a',
        RULES,
    ),
    (
        "what-if ignores other steps",
        LOOM + "trace.py",
        "if running and all(s.id in gone for s in running)",
        "if running and any(s.id in gone for s in running)",
        RULES,
    ),
    (
        "cycle names every edge that touches it",
        LOOM + "graph.py",
        "if a in ring and b in ring]",
        "if a in ring or b in ring]",
        RULES,
    ),
    (
        "retries never end",
        LOOM + "graph.py",
        "for attempt in range(1 + n.retries):",
        "for attempt in range(2 + n.retries):",
        RULES,
    ),
    (
        "tools are not part of the fingerprint",
        LOOM + "setup.py",
        'sorted(set(setup["tools"]))',
        "[]",
        RULES,
    ),
    (
        "a draft is used",
        "src/atlas/core/settings.py",
        "is null then r.status='active'",
        "is null then r.number=(select max(number) from architect.revisions where agent=a.slug)",
        API + "-k chain",
    ),
    (
        "a run follows a promotion",
        "src/atlas/core/settings.py",
        "left join architect.revisions r on r.id=x.revision_id",
        "left join architect.revisions r on r.agent=x.agent and r.status='active'",
        API + "-k chain",
    ),
    (
        "the budget follows a promotion",
        "src/atlas/core/assist.py",
        'pinned(db, job["run_id"])',
        "setup(db, slug)",
        API + "-k budget_reaches",
    ),
    (
        "compare and swap left out",
        LOOM + "revisions.py",
        '(used and used["id"]) != q["active_id"]',
        "False",
        API + "-k stale",
    ),
    (
        "no lock of the agent",
        LOOM + "store.py",
        " for no key update",
        "",
        API + "-k same_moment",
    ),
    (
        "a stale approval stays open",
        "src/atlas/core/records.py",
        'return response(409, stale, "stale")',
        'conflict(stale, "stale")',
        API + "-k stale",
    ),
    (
        "every tool is active",
        "src/atlas/core/settings.py",
        'if t["name"] in row["tools"]',
        "if True",
        API + "-k grants_nothing",
    ),
    (
        "an offer comes back",
        LOOM + "store.py",
        "if not new:",
        "if False:",
        API + "-k seed",
    ),
    (
        "a made-up tool name is a label",
        "src/atlas/core/chat.py",
        'else "Refused tool"',
        "else req.tool",
        API + "-k owner_text",
    ),
    (
        "a retry keeps a withdrawn setup",
        "src/atlas/core/jobs.py",
        "None if parent else p.get",
        "p.get",
        API + "-k every_retry",
    ),
    (
        "a lost step looks finished",
        "src/atlas/core/jobs.py",
        "set state='lost' where",
        "set state='done',ended_at=now() where",
        API + "-k lost_worker",
    ),
]


HERE = Path(__file__).resolve().parents[2]


def share(root: Path, database: str, breaks: list) -> int:
    missed = 0
    with tempfile.TemporaryDirectory() as folder:
        api = Path(folder) / "apps/api"
        shutil.copytree(
            root / "apps/api",
            api,
            ignore=shutil.ignore_patterns(".venv", "__pycache__"),
        )
        for name in ("Atlas_build", "curriculum"):
            (Path(folder) / name).symlink_to(HERE / name)
        env = os.environ | {
            "PYTHONPATH": str(api / "src"),
            "PYTHONDONTWRITEBYTECODE": "1",
            "ATLAS_DATA": str(HERE / ".data"),
            "ATLAS_DB": database,
            "ATLAS_TEST_DB": database,
            "OLLAMA_BASE_URL": "http://127.0.0.1:9",
        }
        command = [str(HERE / "apps/api/.venv/bin/python"), "-m", "pytest", "-q", "-x"]
        for name, file, old, new, tests in breaks:
            path = api / file
            text = path.read_text()
            if text.count(old) != 1:
                print(f"NOT APPLIED  {name}: found {text.count(old)} times", flush=True)
                missed += 1
                continue
            path.write_text(text.replace(old, new))
            done = subprocess.run(
                [*command, "-p", "no:cacheprovider", *tests.split()],
                cwd=api,
                env=env,
                capture_output=True,
                text=True,
            )
            path.write_text(text)
            failed = [x for x in done.stdout.splitlines() if x.startswith("FAILED")]
            missed += not failed
            last = failed[0] if failed else done.stdout[-200:]
            print(
                f"{'caught' if failed else 'MISSED'}  {name}: {last[:150]}", flush=True
            )
    return missed


def main() -> int:
    root = Path(sys.argv[1]).resolve()
    databases = sys.argv[2].split(",")
    assert all(d.startswith("atlas_test_loom") for d in databases)
    only = sys.argv[3] if len(sys.argv) > 3 else ""
    chosen = [b for b in BREAKS if only in b[0]]
    n = len(databases)
    with ThreadPoolExecutor(n) as pool:
        return sum(
            pool.map(lambda i: share(root, databases[i], chosen[i::n]), range(n))
        )


raise SystemExit(main())
