# 0006: Local sandbox and its limits

## Context
ATLAS runs untrusted or user-written code and parsers locally in four places: FORGE Code Lab exercises, PRISM PDF text extraction, PRISM approved experiment scripts, and the opt-in Blood LENS scorer. The local development setup runs on macOS without Docker.

## Decision
Run isolated child processes under macOS `/usr/bin/sandbox-exec` with a default-deny policy (`atlas.agents.forge.sandbox.policy`) that blocks network access and reads outside the Python runtime and temporary work directory, disables executable mapping in temporary scratch space, and omits write rules entirely for read-only tasks (`writes=False` in PRISM extraction and PRISM lab). Wrap every child in `atlas.core.process.limited()` for timeouts, RSS monitoring, output byte caps, and `SIGKILL` of the whole process group. If `sandbox-exec` is missing (such as in Linux/Docker), refuse to run unsandboxed and mark the run unavailable or unverified.

## What it costs
- Apple marks `sandbox-exec` deprecated; a future macOS release could remove or alter it.
- Linux and Docker Compose deployments cannot run Code Lab, PRISM PDF extraction, PRISM lab scripts, or Blood scoring until a Linux sandbox is added.
- Resource monitoring polls `psutil` every 0.06 seconds (best-effort RSS enforcement, not a kernel cgroup hard cap).
- Not proven safe against a determined attacker or kernel/Seatbelt escape.

## What was turned down
- **Docker containers per run:** Docker daemon is off on the target 16 GB laptop and adds startup and memory overhead.
- **Falling back to unsandboxed execution when `sandbox-exec` is absent:** rejected; FORGE returns `unverified` with manual instructions, and PRISM refuses with an error.

## Where in the code
- `apps/api/src/atlas/agents/forge/sandbox.py`
- `apps/api/src/atlas/agents/prism/extract.py`
- `apps/api/src/atlas/agents/prism/lab.py`
- `apps/api/src/atlas/agents/lens/scoring.py`
- `apps/api/src/atlas/core/process.py`
- `.orchestration/DECISIONS.md` (D6)
