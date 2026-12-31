"""Executed as a standalone script inside sandbox-exec. Nothing on stdout is a grade."""

import json
import os
import platform
import resource
import sys
import time
import traceback


def main():
    spec = json.loads(sys.stdin.buffer.read())
    sys.path.extend([os.getcwd(), spec["lib"]])
    resource.setrlimit(resource.RLIMIT_CPU, (spec["timeout"] + 1, spec["timeout"] + 2))
    resource.setrlimit(resource.RLIMIT_FSIZE, (131072, 131072))
    resource.setrlimit(resource.RLIMIT_NOFILE, (96, 96))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    results = []
    torch_version = None
    try:
        if spec["torch"]:
            import torch

            torch_version = torch.__version__
            torch.set_num_threads(1)
        __import__("submission")
    except BaseException:  # noqa: BLE001 - contain learner exits
        traceback.print_exc(limit=4)
        for test in spec["tests"]:
            results.append(["error", "Import failed", 0])
    else:
        for hidden, source in enumerate(spec["sources"]):
            # The hidden suite is kept in memory and its entire output is discarded.
            if hidden:
                sys.stdout.flush()
                sys.stderr.flush()
                with open(os.devnull, "w") as sink:
                    for fd in (1, 2):
                        os.dup2(sink.fileno(), fd)
            ns: dict = {"__name__": "tests"}
            try:
                exec(compile(source, "<tests>", "exec"), ns)  # noqa: S102 - trusted curriculum inside sandbox
            except BaseException:  # noqa: BLE001 - contain learner exits
                if not hidden:
                    traceback.print_exc(limit=4)
                ns: dict = {}
            for test in spec["tests"]:
                if test["hidden"] != bool(hidden):
                    continue
                start = time.monotonic()
                status = "passed"
                message = ""
                try:
                    ns[test["name"]]()
                except BaseException as exc:  # noqa: BLE001 - isolate each test
                    status = "failed" if isinstance(exc, AssertionError) else "error"
                    if not hidden:
                        message = str(exc)[:500]
                        traceback.print_exc(limit=4)
                results.append(
                    [status, message, round((time.monotonic() - start) * 1000)]
                )
    with open("result.json", "w") as out:
        json.dump(
            {
                "results": results,
                "python": platform.python_version(),
                "torch": torch_version,
            },
            out,
        )


if __name__ == "__main__":
    main()
