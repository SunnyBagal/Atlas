"""Self-run, not proctored. A local Python learner shares this interpreter.

The parent withholds hidden source until the visible phase is complete. Nothing
on stdout, on disk, or in an exit status can constitute a successful grade.
"""

import builtins
import json
import os
import platform
import resource
import sys
import time
import traceback


def main():
    read = sys.stdin.buffer.readline
    loads = json.loads
    dumps = json.dumps
    write = os.write
    exit_now = os._exit
    execute = builtins.exec
    compile_suite = builtins.compile
    original_dump = json.dump
    spec = loads(read())
    fd = spec.pop("fd")
    sys.path.extend([os.getcwd(), spec["lib"]])
    resource.setrlimit(resource.RLIMIT_CPU, (spec["timeout"] + 1, spec["timeout"] + 2))
    resource.setrlimit(resource.RLIMIT_FSIZE, (131072, 131072))
    resource.setrlimit(resource.RLIMIT_NOFILE, (96, 96))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    version = platform.python_version()
    torch_version = None
    results = []

    def verify():
        if (
            builtins.exec is not execute
            or json.dump is not original_dump
            or json.dumps is not dumps
        ):
            exit_now(70)

    def run(suite, hidden):
        verify()
        namespace: dict = {"__name__": "tests"}
        broken = ""
        try:
            execute(compile_suite(suite["source"], "<tests>", "exec"), namespace)
        except BaseException as exc:  # noqa: BLE001 - isolate test import
            missing = getattr(exc, "name_from", None)
            if isinstance(exc, ImportError) and exc.name == "submission" and missing:
                broken = f"Your code must define {missing}"
            else:
                broken = f"The tests could not start: {exc}"[:500]
            if not hidden:
                print(broken, file=sys.stderr)
            namespace = {}
        for name in suite["names"]:
            if broken:
                results.append(["error", "" if hidden else broken, 0])
                continue
            start = time.monotonic()
            status = "passed"
            message = ""
            try:
                namespace[name]()
            except BaseException as exc:  # noqa: BLE001 - contain learner exits
                status = "failed" if isinstance(exc, AssertionError) else "error"
                if not hidden:
                    message = str(exc)[:500]
                    traceback.print_exc(limit=4)
            verify()
            results.append([status, message, round((time.monotonic() - start) * 1000)])

    try:
        if spec["torch"]:
            import torch

            torch_version = torch.__version__
            torch.set_num_threads(1)
        __import__("submission")
    except BaseException:  # noqa: BLE001 - any failed import fails the attempt
        traceback.print_exc(limit=4)
        exit_now(71)
    run(spec, False)
    sys.stdout.flush()
    sys.stderr.flush()
    with open(os.devnull, "w") as sink:
        for stream in (1, 2):
            os.dup2(sink.fileno(), stream)
    write(fd, b"visible-complete\n")
    hidden = loads(read())
    if hidden:
        run(hidden, True)
    verify()
    # The parent issues its nonce only once both phases have completed.
    payload = dumps(
        {"results": results, "python": version, "torch": torch_version}
    ).encode()
    write(fd, b"tests-complete\n")
    nonce = read().strip()
    write(fd, nonce + b" " + payload + b"\n")
    exit_now(0)  # no learner atexit callbacks after grading


if __name__ == "__main__":
    main()
