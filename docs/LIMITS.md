# Known Limits

This document lists what ATLAS does not do, what has not been tested against external services, and what remains open at commit `b08d464`.

Earlier audit and real-use faults that were fixed in commits `02647bb`, `9518834`, `de6e714`, and `b08d464` (private memories in search/activity, HELM shared-artifact byte verification, demo data in metrics and reset, FOUNDRY handled handoffs, FORGE roadmap advancement and submission counts, HELM next-action wording, LENS Markdown reports, LOOM preparation spans, and web axe/form fixes) are not repeated here.

## Model quality and external services
- **Answers of a small local model need checking.** On 2027-01-02 all 93 synthetic cases went once to `llama3.1:8b` at temperature 0 (`benchmarks/results/agent-evals.json`). All got an answer. The strict pattern check passed 5, called 8 wrong and left 80 to read. One reader, the author of the chat rules, read them: most were usable, roughly a quarter of those outside LENS had a real mistake, such as wrong arithmetic (a payback time although the net saving is negative), a fact read wrongly, or the wrong agent's page. The chat rules were changed a little after that run, and only 8 cases were repeated. Larger models and hosted ones are not measured.
- **The chat only reads and writes text.** It changes no record. A model may still claim that it did, so the assistant always shows a note about it. LENS shows the stored decision, never the model's own.
- **Hosted model providers are IMPLEMENTED, not verified live.** OpenAI-compatible and Anthropic adapters (`apps/api/src/atlas/core/providers.py`) have unit and gating tests, but have not been tested against the real paid APIs.
- **PRISM arXiv search is IMPLEMENTED, not verified live.** Live search against `export.arxiv.org` (`apps/api/src/atlas/agents/prism/arxiv.py`) is off by default and has been tested against stubbed HTTP responses only, not against the live arXiv service.
- **Blood LENS scorer is EXPERIMENTAL.** `experiments/blood/lens` (`v0.0.28`) is pre-alpha software, opt-in for synthetic data only, slower than in-process Python when rows are already in memory, and falls back to Python on error (see [BLOOD_EXPERIMENT.md](BLOOD_EXPERIMENT.md)).

## Privacy, retention, and backups
- **Old conversations are hidden, not deleted.** The `retention_days` setting in Settings (`apps/web/src/app/settings.tsx`) filters `core.messages` on read (`apps/api/src/atlas/core/chat.py`). Older rows remain in PostgreSQL and in database backups.
- **Backups have no screen in Settings.** Creating, verifying, and restoring backups are CLI-only (`scripts/backup.py`, `scripts/restore.py`, `scripts/db.sh`; see [BACKUP.md](BACKUP.md)). There is no backup button, schedule, or restore flow in the web UI.
- **Memory export includes private memories.** `GET /api/memories/export` exports all `core.memories` rows for the owner, including `sensitivity='private'` entries (private memories remain excluded from global search, agent retrieval, and activity log subjects).
- **Secret scanning is pattern-based.** `apps/api/src/atlas/core/secrets.py` recognises known key, token, contact, and local-path shapes. A clean scan does not guarantee text is free of secrets, so owner review before sharing is still required.

## Sandbox and local execution
FORGE Code Lab, PRISM PDF text extraction, PRISM Lab runs, and the opt-in Blood scorer isolate child processes with macOS `/usr/bin/sandbox-exec` and `apps/api/src/atlas/core/process.py`.
- **Not proven safe against a determined attacker.** The sandbox is meant for the owner's own exercises, scripts, and local PDFs. It does not defend against macOS kernel or Seatbelt sandbox escapes, timing side channels, or vulnerabilities inside the Python runtime itself.
- **macOS-only and deprecated by Apple.** `/usr/bin/sandbox-exec` is marked deprecated by Apple and does not exist on Linux or inside `infra/compose.yaml`. Without it, ATLAS refuses to run unsandboxed: FORGE marks attempts `unverified`, PRISM refuses PDF extraction and sandbox runs, and LENS falls back to Python.
- **Best-effort memory limits.** `limited()` polls child RSS via `psutil` every 0.06 seconds rather than enforcing a hard kernel cgroup memory cap. A process that allocates very rapidly can briefly exceed its RSS limit before `SIGKILL` arrives.
- **Practice is not proctored.** FORGE exercise checks run locally on the owner's machine and assume honest use.

## Evaluation checks
`tests/evals/check_evals.py` and `scripts/agent-evals.py` share one deterministic pattern scorer across 93 synthetic cases (9 agents).
- **What it can tell:** whether a reply omits a required decision (`block`, `skip`, `investigate`, refusal), makes an unnegated forbidden claim, or leaks a private sentinel marker. Across 186 bad examples and 54 fresh blind/adversarial wrong answers, none passed.
- **What it cannot tell:** whether a reply written in unfamiliar phrasing is still right, or whether reasoning, tone, and subtle nuance are good. In an adversarial paraphrase test of 27 terse valid answers, 11 failed because they used synonyms not in the regexes. In a second test by another author, in everyday words, all 6 right answers failed and all 9 wrong ones were refused. Because pattern checks are one-sided, `scripts/agent-evals.py` labels missing-pattern outputs `read` and saves every answer for human review. Real model outputs still need a person or a calibrated judge.

## Workflow, UI, and testing limits
- **One worker runs jobs one at a time.** `apps/api/src/atlas/worker.py` claims one leased job per loop; a slow model call or sandbox run delays queued jobs behind it.
- **No background schedules in Settings.** Tasks, reviews, backups, and external checks are manual-first; there are no built-in recurring job schedules in Settings.
- **Approvals cannot be edited in place.** Pending approvals are bound to a `payload_hash`; changing scope requires rejecting the request and submitting a new one (see [ADR 0004](adr/0004-approval-before-sharing.md)).
- **Browser Back button discards open form text.** Pressing Back while a form is open closes it without keeping unsaved input (observed on the FOUNDRY task form).
- **Untested live-browser combinations.** Automated responsive and `axe-core` checks cover all 9 workspaces and 6 shared pages, but a full single-session manual walkthrough has not been repeated at 390 px width, with live models, or for every form's edge interactions (double-click, long text, two tabs, and Back button were tested on FOUNDRY and RADAR forms, not on every form).
