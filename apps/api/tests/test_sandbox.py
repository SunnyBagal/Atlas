import subprocess

import pytest

from atlas.agents.forge import sandbox
from atlas.agents.forge.curriculum import key, load
from atlas.agents.forge.sandbox import SANDBOX, run_code
from atlas.core.db import ROOT


@pytest.mark.skipif(not SANDBOX.exists(), reason="macOS only")
@pytest.mark.parametrize(
    "slug",
    sorted(
        p.parent.name for p in (ROOT / "curriculum/exercises").glob("*/solution.py")
    ),
)
async def test_runtime(slug):
    _, exercises = load(ROOT / "curriculum")
    e = exercises[key("exercise", slug)]
    result = await run_code(e, e["solution"], "submit")
    assert result["status"] == "passed", result["stderr"]
    assert all(t["message"] is None for t in result["tests"] if t["hidden"])
    wrong = next(
        iter(sorted((ROOT / "curriculum/exercises" / slug).glob("wrong_*.py")))
    )
    assert (await run_code(e, wrong.read_text(), "submit"))["status"] != "passed"


@pytest.mark.skipif(not SANDBOX.exists(), reason="macOS only")
async def test_limits():
    ex = {
        "tests": [{"name": "test_one", "hidden": False}],
        "needs_torch": False,
        "timeout_s": 2,
        "test_visible": "from submission import x\ndef test_one():assert x==1",
        "test_hidden": "",
    }
    for code, expected in [
        ("import tempfile,numpy; tempfile.TemporaryFile().close();x=1", "passed"),
        ("open('submission.py','w');x=1", "error"),
        (
            "import os; [open(os.path.join(os.environ['TMPDIR'],str(i)),'wb').write(b'x'*100000) for i in range(100)];x=1",
            "error",
        ),
        ("x=0", "failed"),
        ("x=1", "passed"),
        ("while True: pass", "timeout"),
        (
            "import socket; socket.create_connection(('127.0.0.1',1),timeout=.2);x=1",
            "error",
        ),
        (f"open({str(ROOT.parent / '.ssh')!r});x=1", "error"),
        ("print('passed');raise Exception()", "error"),
    ]:
        result = await run_code(ex, code, "run")
        assert result["status"] == expected, result["stderr"]
        if "socket.create_connection" in code:
            assert "PermissionError" in result["stderr"]


@pytest.mark.skipif(not SANDBOX.exists(), reason="macOS only")
async def test_result_channel():
    ex = {
        "tests": [
            {"name": "test_visible", "hidden": False},
            {"name": "test_later", "hidden": True},
        ],
        "timeout_s": 4,
        "needs_torch": False,
        "test_visible": "from submission import x\ndef test_visible(): assert x == 1",
        "test_hidden": "# later-only-fixture\nfrom submission import x\ndef test_later(): assert x == 1",
    }
    # Neither an apparent result file nor shutdown callbacks should affect the grade.
    forged = {
        "results": [["passed", "", 1], ["passed", "", 1]],
        "python": "3",
        "torch": None,
    }
    for code in [
        f"import json,os; json.dump({forged!r},open('result.json','w'));os._exit(0)",
        "import os;os._exit(0)",
        "import atexit;atexit.register(print,'passed');x=0",
        "import json;json.dump=lambda *args:None;x=0",
        "import builtins;builtins.exec=lambda *args:None;x=0",
    ]:
        result = await run_code(ex, code, "submit")
        assert result["status"] in ("failed", "error")
    probe = """import sys
frame=sys._getframe()
while frame:
    print(frame.f_locals.get('spec',{}))
    frame=frame.f_back
x=1
"""
    actual = await run_code(ex, probe, "submit")
    assert actual["status"] == "passed"
    assert "later-only-fixture" not in actual["stdout"]


@pytest.mark.skipif(not SANDBOX.exists(), reason="macOS only")
async def test_scratch_no_native_mapping():
    import sysconfig
    from pathlib import Path

    lib = next(
        p
        for p in Path(sysconfig.get_config_var("DESTSHARED")).glob("*.so")
        if p.stat().st_size < 128 * 1024
    )
    ex = {
        "tests": [{"name": "test_mapping", "hidden": False}],
        "timeout_s": 4,
        "needs_torch": False,
        "test_visible": "from submission import denied\ndef test_mapping():assert denied",
    }
    probe = f"""import os,shutil,ctypes
path=shutil.copyfile({str(lib)!r},os.path.join(os.environ['TMPDIR'],'copy.so'))
try:
    ctypes.CDLL(path)
    denied=False
except OSError as e:
    print(str(e))
    denied=True
"""
    result = await run_code(ex, probe, "run")
    assert result["status"] == "passed", result
    assert any(
        word in result["stdout"].lower()
        for word in ("denied", "not permitted", "sandbox", "not allowed")
    ), result


@pytest.mark.skipif(not SANDBOX.exists(), reason="macOS only")
async def test_errors_help_the_learner():
    ex = {
        "tests": [
            {"name": "test_a", "hidden": False},
            {"name": "test_b", "hidden": False},
            {"name": "test_c", "hidden": True},
        ],
        "timeout_s": 5,
        "needs_torch": False,
        "test_visible": "from submission import f\ndef test_a(): f()\ndef test_b(): f()",
        "test_hidden": "from submission import f\ndef test_c(): f()",
    }
    r = await run_code(ex, "def other(): pass", "submit")
    assert r["status"] == "error"
    assert [t["message"] for t in r["tests"]] == ["Your code must define f"] * 2 + [
        None
    ]
    assert r["stderr"].strip() == "Your code must define f"

    r = await run_code(ex, "import json\ndef f(): json.loads('{')", "run")
    assert 'File "submission.py", line 2' in r["stderr"], r["stderr"]
    assert "json/__init__.py" in r["stderr"]
    r2 = await run_code(ex, "open('/nope/' + __file__)", "run")
    for text in (r["stderr"], r2["stderr"]):
        assert "harness.py" not in text and "atlas-lab-" not in text
        assert not any(p in text for p in ("/Users/", "/private/", "/Library/")), text


@pytest.mark.parametrize("writes", [True, False])
def test_a_read_only_sandbox_creates_nothing(tmp_path, writes):
    work = tmp_path.resolve()
    code = """
import os
for make in (lambda: os.mkdir("tmp"), lambda: open("tmp/a", "w").close(), lambda: open("b", "w").close()):
    try:
        make()
        print("made")
    except OSError:
        print("refused")
"""
    done = subprocess.run(
        [str(sandbox.SANDBOX), "-p", sandbox.policy(work, writes=writes)]
        + [str(sandbox.PYTHON), "-I", "-B", "-S", "-c", code],
        cwd=work,
        capture_output=True,
        text=True,
        timeout=20,
        check=True,
    )
    allowed = "made" if writes else "refused"
    assert done.stdout.split() == [allowed, allowed, "refused"]
