"""Supervise just the processes this invocation starts."""

import json
import os
import signal
import socket
import subprocess
import sys
import time
from pathlib import Path
from urllib.request import urlopen

api = "apps/api"
python = str(Path(sys.executable).absolute())
children = []


def stop(*args):
    raise SystemExit()


signal.signal(signal.SIGTERM, stop)
for key in ("ATLAS_API_PORT", "ATLAS_WEB_PORT"):
    with socket.socket() as s:
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        s.bind(("127.0.0.1", int(os.environ[key])))
owned = (
    subprocess.run(
        ["scripts/db.sh", "status"], capture_output=True, check=False
    ).returncode
    != 0
)
try:
    subprocess.run(["scripts/db.sh", "start"], check=True)
    for mod in (["alembic", "upgrade", "head"], ["atlas.seed"]):
        subprocess.run([python, "-m", *mod], cwd=api, check=True)
    for cmd, cwd in [
        (
            [
                python,
                "-m",
                "uvicorn",
                "atlas.main:app",
                "--host",
                "127.0.0.1",
                "--port",
                os.environ["ATLAS_API_PORT"],
                "--no-access-log",
            ],
            api,
        ),
        ([python, "-m", "atlas.worker"], api),
        (["node_modules/.bin/vite"], "apps/web"),
    ]:
        children.append(subprocess.Popen(cmd, cwd=cwd, start_new_session=True))
    url = f"http://localhost:{os.environ['ATLAS_WEB_PORT']}/"
    for i in range(120):
        if any(p.poll() is not None for p in children):
            sys.exit("A development process exited")
        try:
            if json.load(urlopen(url + "api/health", timeout=1))["status"] == "ok":
                break
        except (OSError, ValueError):
            pass
        time.sleep(0.25)
    else:
        sys.exit("Startup timed out")
    print(url + "?token=" + Path(".data/token").read_text().strip(), flush=True)
    while all(p.poll() is None for p in children):
        time.sleep(0.5)
except KeyboardInterrupt:
    pass
finally:
    for p in children:
        if p.poll() is None:
            os.killpg(p.pid, signal.SIGTERM)
    for p in children:
        try:
            p.wait(timeout=8)
        except subprocess.TimeoutExpired:
            os.killpg(p.pid, signal.SIGKILL)
            p.wait()
    if owned:
        subprocess.run(["scripts/db.sh", "stop"], check=True)
