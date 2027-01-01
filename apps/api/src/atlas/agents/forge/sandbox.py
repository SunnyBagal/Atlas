import asyncio
import json
import os
import re
import secrets
import sys
import sysconfig
import tempfile
import time
from pathlib import Path

from atlas.core.db import encode
from atlas.core.process import limited

SANDBOX = Path("/usr/bin/sandbox-exec")
PYTHON = Path(sys.executable).resolve()
LIB = Path(sysconfig.get_path("purelib")).resolve()
MANUAL = "Code Lab isolation is not configured. Run the visible tests manually in an isolated environment and paste your output."


def policy(work, writes=True):
    """`writes=False` leaves the rule out: a later general deny does not beat it."""
    paths = [
        sys.base_prefix,
        str(LIB),
        "/System/Library",
        "/System/Volumes/Preboot/Cryptexes/OS",
        "/System/Cryptexes",
        "/private/var/db/dyld",
        "/private/preboot/Cryptexes/OS",
        "/usr/lib",
        "/usr/share/zoneinfo",
    ]
    reads = " ".join(f"(subpath {json.dumps(p)})" for p in paths)
    tmp = f"(subpath {json.dumps(str(work / 'tmp'))})" if writes else ""
    write = f'(allow file-write* {tmp} (literal "/dev/null"))'
    return f"""(version 1)
    (deny default)
    (import "dyld-support.sb")
    (allow process-exec (literal {json.dumps(str(PYTHON))}) (literal {json.dumps(sys.base_prefix + "/Resources/Python.app/Contents/MacOS/Python")}))
    (allow sysctl-read)
    (allow file-read-metadata (path-ancestors {json.dumps(sys.base_prefix)}) (path-ancestors {json.dumps(str(work))}) (path-ancestors {json.dumps(str(LIB))}))
    (allow file-map-executable {reads})
    (allow file-read* (subpath {json.dumps(str(work))}) {reads} (literal "/dev/null") (literal "/dev/urandom") (literal "/dev/random"))
    {write}
    (deny file-map-executable (subpath {json.dumps(str(work / "tmp"))}))
    """


FRAME = re.compile(r'  File "([^"\n]*)", line \d+.*\n(?:    .*\n)*')
RUNTIME = sorted({str(LIB), sysconfig.get_path("stdlib")}, key=len, reverse=True)


def clean(text, work):
    """Keep the learner's own frames and remove local absolute paths."""
    text = FRAME.sub(
        lambda m: "" if m[1].endswith(("/harness.py", "/runpy.py")) else m[0], text
    )
    for prefix in (str(work), str(work).removeprefix("/private"), *RUNTIME):
        text = text.replace(prefix + "/", "")
    return re.sub(
        r"(?<![\w.])/(?:Users|private|Library|opt|var|usr)/[^\s\"':]*/", "", text
    )


async def run_code(ex, code, mode):
    tests = sorted(
        [t for t in ex["tests"] if mode == "submit" or not t["hidden"]],
        key=lambda t: t["hidden"],
    )
    output: dict = {
        "stdout": "",
        "stderr": "",
        "tests": [
            {
                "name": t["name"],
                "hidden": t["hidden"],
                "message": None,
                "status": "not_run",
                "duration_ms": None,
            }
            for t in tests
        ],
        "environment": None,
        "duration_ms": None,
    }
    if not SANDBOX.exists():
        return output | {"status": "unverified", "stderr": MANUAL}
    start = time.monotonic()
    timeout = min(120, max(1, int(ex["timeout_s"])))
    with tempfile.TemporaryDirectory(prefix="atlas-lab-") as path:
        work = Path(path).resolve()
        tmp = work / "tmp"
        tmp.mkdir(mode=0o700)

        def check_scratch():
            # Do not follow learner-created symlinks. Also bound tiny files.
            total = 0
            for count, entry in enumerate(tmp.rglob("*"), 1):
                try:
                    total += entry.lstat().st_size
                except FileNotFoundError:
                    continue
                if count > 1024 or total > 8 * 1024 * 1024:
                    raise ValueError("Temporary storage limit exceeded")

        (work / "submission.py").write_text(code)
        (work / "harness.py").write_bytes(
            Path(__file__).with_name("harness.py").read_bytes()
        )
        visible = {
            "source": ex["test_visible"],
            "names": [t["name"] for t in tests if not t["hidden"]],
            "timeout": timeout,
            "lib": str(LIB),
            "torch": ex["needs_torch"],
        }
        hidden = (
            {
                "source": ex["test_hidden"],
                "names": [t["name"] for t in tests if t["hidden"]],
            }
            if mode == "submit"
            else None
        )
        env = {
            "HOME": str(work),
            "TMPDIR": str(tmp),
            "OMP_NUM_THREADS": "1",
            "OPENBLAS_NUM_THREADS": "1",
            "MKL_NUM_THREADS": "1",
            "CUDA_VISIBLE_DEVICES": "",
            "LC_ALL": "C",
        }
        read_fd, write_fd = os.pipe()
        reader = asyncio.StreamReader(limit=131072)
        transport, _ = await asyncio.get_running_loop().connect_read_pipe(
            lambda: asyncio.StreamReaderProtocol(reader), os.fdopen(read_fd, "rb")
        )
        sender = os.fdopen(write_fd, "wb")
        result: dict = {}

        async def exchange(stream):
            sender.close()
            stream.write((encode(visible | {"fd": write_fd}) + "\n").encode())
            await stream.drain()
            if await reader.readline() != b"visible-complete\n":
                return
            stream.write((encode(hidden) + "\n").encode())
            await stream.drain()
            if await reader.readline() != b"tests-complete\n":
                return
            nonce = secrets.token_hex(32).encode()
            stream.write(nonce + b"\n")
            await stream.drain()
            received, _, data = (await reader.readline()).partition(b" ")
            if not secrets.compare_digest(received, nonce) or await reader.read(1):
                return
            result.update(json.loads(data))

        try:
            rc, out, err = await limited(
                [
                    str(SANDBOX),
                    "-p",
                    policy(work),
                    str(PYTHON),
                    "-I",
                    "-B",
                    "-S",
                    "-u",
                    str(work / "harness.py"),
                ],
                b"",
                pass_fds=(write_fd,),
                exchange=exchange,
                timeout=timeout,
                rss_mb=1200,
                limit=65536,
                cwd=work,
                check_resources=check_scratch,
                env=env,
            )
            output.update(
                stdout=out.decode(errors="replace"), stderr=err.decode(errors="replace")
            )
            if rc and b"sandbox-exec:" in err:
                return output | {"status": "unverified", "stderr": MANUAL}
            if rc or not result or not tests:
                for test in output["tests"]:
                    test["status"] = "error"
                raise ValueError("No verified results")
            output["environment"] = {
                "python": result["python"],
                "torch": result["torch"],
                "device": "cpu",
            }
            for test, (status, msg, ms) in zip(
                output["tests"], result["results"], strict=True
            ):
                if status not in ("passed", "failed", "error") or type(ms) is not int:
                    raise ValueError
                test.update(
                    status=status,
                    message=None if test["hidden"] else clean(str(msg)[:500], work),
                    duration_ms=ms,
                )
            states = {t["status"] for t in output["tests"]}
            output["status"] = (
                "error"
                if "error" in states
                else "failed"
                if "failed" in states
                else "passed"
            )
        except TimeoutError:
            output.update(status="timeout", stderr="Time limit exceeded")
        except (OSError, ValueError, KeyError, TypeError, RecursionError) as exc:
            output.update(
                status="error", stderr=output["stderr"] or f"Execution failed: {exc}"
            )
        finally:
            sender.close()
            transport.close()
        output["stderr"] = clean(output["stderr"], work)
    output["duration_ms"] = round(1000 * (time.monotonic() - start))
    return output
