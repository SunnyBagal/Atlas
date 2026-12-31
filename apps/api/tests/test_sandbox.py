import pytest

from atlas.agents.forge.curriculum import key, load
from atlas.agents.forge.sandbox import SANDBOX, run_code
from atlas.core.db import ROOT


@pytest.mark.skipif(not SANDBOX.exists(), reason="macOS only")
@pytest.mark.parametrize("slug", ["outcome-report", "fix-silent-broadcast"])
async def test_runtime(slug):
    _, exercises = load(ROOT / "curriculum")
    e = exercises[key("exercise", slug)]
    result = await run_code(e, e["solution"], "submit")
    assert result["status"] == "passed", result["stderr"]
    assert all(t["message"] is None for t in result["tests"] if t["hidden"])
    assert (await run_code(e, e["starter_code"], "run"))["status"] != "passed"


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
