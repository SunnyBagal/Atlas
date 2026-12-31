# T-101 fixes from orchestrator verification
**F1 (P1) Code Lab rejects any correct solution that uses `torch.optim`.** `fix-training-loop/solution.py` returns `error` on submit. Creating an optimizer lazily imports `torch._dynamo`, which calls `tempfile.gettempdir()`; the policy allows writes only to `result.json`, so it raises `FileNotFoundError: No usable temporary directory`, and later tests then fail with "Artifact of type=precompile already registered".
- Create an empty `tmp/` inside the work dir, point `TMPDIR` at it, and allow reads and writes in that subpath only. Keep `submission.py`, `harness.py` and the work dir root read-only, keep RLIMIT_FSIZE, and add a cap on total bytes in `tmp/`. No execution or library mapping from it.
- `numpy` is missing from the lab environment (torch warns; learners will import it). Add it to the `lab` extra, matching `curriculum/requirements.txt`.
**F2 (P2) Regression test:** run every `curriculum/exercises/*/solution.py` through the app's `run_code` in submit mode and expect `passed`; run one `wrong_*.py` each and expect not `passed`. Mark it slow if needed, but it must run before release.
**F3** ruff 121 errors, mypy 21. **F4** NOT NULL/CHECK constraints and foreign-key indexes (sent earlier).
Verified good: file, home, SSH, network, fork, spawn, /tmp, result forging, memory and infinite-loop attempts were all contained.
