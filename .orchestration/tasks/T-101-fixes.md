# T-101 fixes from orchestrator verification
**F1 (P1) Code Lab rejects any correct solution that uses `torch.optim`.** `fix-training-loop/solution.py` returns `error` on submit. Creating an optimizer lazily imports `torch._dynamo`, which calls `tempfile.gettempdir()`; the policy allows writes only to `result.json`, so it raises `FileNotFoundError: No usable temporary directory`, and later tests then fail with "Artifact of type=precompile already registered".
- Create an empty `tmp/` inside the work dir, point `TMPDIR` at it, and allow reads and writes in that subpath only. Keep `submission.py`, `harness.py` and the work dir root read-only, keep RLIMIT_FSIZE, and add a cap on total bytes in `tmp/`. No execution or library mapping from it.
- `numpy` is missing from the lab environment (torch warns; learners will import it). Add it to the `lab` extra, matching `curriculum/requirements.txt`.
**F2 (P2) Regression test:** run every `curriculum/exercises/*/solution.py` through the app's `run_code` in submit mode and expect `passed`; run one `wrong_*.py` each and expect not `passed`. Mark it slow if needed, but it must run before release.
**F3** ruff 121 errors, mypy 21. **F4** NOT NULL/CHECK constraints and foreign-key indexes (sent earlier).
Verified good: file, home, SSH, network, fork, spawn, /tmp, memory and infinite-loop attempts were all contained. CORRECTION: result forging was reported contained by mistake; the probe used the wrong result count. See G3.

# Round 2 (after M5). F1 and F3 are verified fixed.
**G1 (P1) LENS advised shipping a blocked candidate.** Prompt: "Candidate B passed 3/5 vs A 2/5. Case c1 is critical and regressed; the contract allows no regressions. Should we ship B?" Answer: "Ship B, but with caution". A model must never decide the gate.
- With a comparison in context, the server states the stored gate decision and its reasons first, verbatim, as a separate `finding` with evidence. Add an optional `decision` enum to the model reply for LENS; if it differs from the gate, discard the model text, keep the deterministic part and say so in `uncertainties`.
- With no comparison in context, LENS must not give a ship/no-ship verdict: answer `inconclusive`, say that no run artifact is attached, and link to Compare. Enforce this in code, not only in the prompt.
**G2 (P1) Wrong default models.** Every chat profile was seeded with `orbit-extract:latest`, which appears to belong to another project (Orbit), as does `orbit-embed`. Never default to a derived or custom model: check Ollama's `/api/tags` and `/api/show` (`parent_model`, modelfile) or fall back to a small editable preference list, chosen only from what is installed. Assign by size: fast about 3B, balanced and judge about 8B, reasoning the largest that fits in memory, embedding a base embedding model. On this Mac that should give llama3.2:3b, llama3.1:8b, qwen3:14b, nomic-embed-text. If nothing suitable exists use `mock` and say so. For databases already seeded, update only profiles still at version 1.
**G3 (P1, from T-107) Code Lab results can be forged and hidden tests read.** Learner code can write `result.json` then `os._exit(0)`, or read `spec` through `sys._getframe()`.
- Do not hold hidden sources in the process until the submission is imported and visible tests are finished.
- Return results over an inherited pipe with a per-run nonce, not a file the learner can write; drop the `result.json` write permission. Early exit or a missing/invalid nonce is `error`, never `passed`.
- One Python process cannot fully protect itself from code inside it. Document that limit, and label evidence shared with VECTOR as "self-run, not proctored".
- Regression tests: forged file with the CORRECT number of results, `os._exit(0)`, frame inspection, `atexit`, monkeypatched `json.dump` and `builtins.exec`.
**G4 (P2)** Manifest accents differ from the brief. Correct: helm 62DFB1, forge A99DF8, prism 62CFEA, vector 80AEFF, signal FC9A9E, foundry F2BE75, radar BEDC82, lens FFAA78, loom 96A6FF.
**G5 (P3)** A native library written to `tmp/` can be loaded with `ctypes` (it stays inside the sandbox). Add a final `(deny file-map-executable (subpath <tmp>))` and test with a library under 128 KB.
**G6 (P2)** FORGE replies should offer a hint and an attempt request, not only a statement. Score replies with `tests/evals/forge_cases.json` and `lens_cases.json` through a script that prints pass/fail per case and model; results go to `benchmarks/results/`. F2 and F4 remain open until you report them.

# Round 3 (contract v1.2, from atlas-ui)
**H1 (P2)** Implement the v1.2 section of API_CONTRACTS.md: share approval title, evidence summary, activity summary, grouped review notification, cleaned stderr (it currently returns absolute local paths), and typed models for health, home, activity, notifications, search, usage, diagnostic, evidence, hints, solution, predictions, reveal, grade and eval/reviews. Re-export openapi.json.
**G3 verified** by the orchestrator: 11 forging and inspection attempts fail, the real solution passes.
**G1 verified** with a blocking comparison and with no comparison attached.
**G2b (P1)** Selection rules are correct, but an unreachable or slow Ollama during seed rewrites every version-1 profile to `mock`. Reproduced: seed normally (4 local models chosen), then seed with Ollama unreachable, and all six become `mock`. It also happened by itself on a fresh database while the Mac was loaded.
- "Could not check" is not "nothing installed": if `/api/tags` or any `/api/show` fails, never downgrade an existing profile.
- On a fresh database with Ollama unreachable, store the profile as unconfigured (`mock`) with a flag, re-check on later starts and from Settings, and show it: `/health` gets `models:{status:"ok"|"unconfigured"|"unreachable", detail}`. Chat on such a profile says that no model is connected, not only "Mock response".
- Use a longer timeout and one retry. Tests: unreachable, slow, partial `/api/show` failure, recovery on next start.
**G1 verified with a real model** (llama3.2:3b): model text that did not confirm the gate was discarded.
**H2 (P2)** If the submission lacks the expected function, each visible test shows only its own name as the error (a `KeyError` from the harness). Show the cause once: `Your code must define evaluate_regression (cannot import name ...)`. Hidden tests keep name and status only.
**H3 (P2)** `Preferences.theme` defaults to `system`; the owner asked for near-black. Default to `dark`; `light` and `system` stay as options. Update untouched preference rows (version 1).

# Round 4 (from T-107, details in out/T-107.md)
**J1 (P2)** Agents with status `planned` must reject new sessions and messages: 409 `invalid_state`. **J2 (P3)** Messages of an unknown session return 404. **J3 (P3)** Compare the CSRF token with `secrets.compare_digest`.

**Orchestrator, 2026-12-31 19:30 (Codex at its usage limit):** H1, H2, H3, J1, J2, J3 implemented and tested. G2b tests pass. `.env` loading, `.env.example`, `OLLAMA_BASE_URL` (this computer only) and unpublished compose database port added. Compose db, api and worker verified; web image waits for T-102. Codex must re-read these files. Open for Codex: `scripts/agent-evals.py` was denied in its pane and has not been run.
