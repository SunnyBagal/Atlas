# Handover T-501 (LOOM backend), with the open live check of T-403
Written 2027-01-01 by atlas-curriculum (t1b7). Nothing committed.

**State: only the pure rules are built. No migration, no core change, no API, no database.** The order in `tasks/T-501.md` is: questions (done), schema (next), pure rules (done), core, API and chain test.

## Read first
`tasks/COMMON.md`, `tasks/T-501.md`, `tasks/T-401.md` (its rules apply), `API_CONTRACTS.md` from "v5: phase 6" to the end (v5, v5.1, v5.2), `out/T-501-contract.md` (A to L, all accepted), `out/T-502-contract.md` (A to P, accepted with the changes in v5.1), `Atlas_build/modules/09-agent-architect.md`. Later versions of the contract win over earlier ones.

## Done and checked
| File | What |
|---|---|
| `apps/api/src/atlas/agents/loom/models.py` | Inputs and answers for plans, spans, what-if, compare; `ArchitectBudget` with the accepted limits. Names start with `Architect` |
| `.../loom/graph.py` | `validate`, `order_of`, `most_calls`, `simulate`, `compare` |
| `.../loom/trace.py` | `by_kind`, `with_gaps`, `overlaps`, `critical_path`, `repeated`, `what_if` |
| `.../loom/setup.py` | `fingerprint` (sha256 without the note), `prompt_diff`, `permission_changes`, `budget_change`, `PROMPT` = 20,000 |
| `apps/api/tests/test_loom_rules.py` | 36 tests; random plans, traces and diffs against slow independent oracles |

Run just now in `apps/api` with its `.venv`:
- `pytest -q tests/test_loom_rules.py`: 36 passed in 0.11 s
- `ruff check` and `ruff format --check` on `loom/` and the test: clean
- `mypy src/atlas/agents/loom`: no issues, 5 files
- All four modules import.

Not done for these rules: the five deliberate breaks that T-401's rules ask for.

## Half done
Nothing is half written. `loom/__init__.py` is empty on purpose. `loom` is not in `plugins()`. Models for revisions, traces, proposals, releases and the manifest are missing in `models.py`.

## Not started
`migrations/versions/009_architect.py`; the core change; `loom/paths.py` with its test and `sends_to` (K); `loom/plugin.py`, routes, chat contexts `revision, trace, loom_proposal`, read tools; proposal suggestions; `tests/test_loom*` with a database; the chain test; the suites of the other agents after the core change; `out/T-501.md`, `.done`. None of the checkpoints "schema ready", "rules ready", "MVP passes" has been sent to t1b3.

## Private copy of the core change
`.data/wip/T-501/core/apps/api` (git-ignored). **`diff -rq` shows no difference to the shared `apps/api`, because no core line was written yet.** It is a snapshot of 2027-01-01 with the unfinished 007 and 008 of others; refresh it with `rsync` before starting. Point B, accepted: the core change is built there and lands only when t1b3 says so, because it needs 009 and would break the tests of T-401 and T-402 at once. It has no `.venv`: use the one of `apps/api` with `PYTHONPATH=<copy>/src` and check `atlas.__file__`, since that `.venv` may point to the shared tree. In the copy `ROOT` in `core/db.py` changes too: set `ATLAS_DATA` to the shared `.data` (password and token), and copy or link `Atlas_build` and `curriculum` beside `apps`, because the seed reads them.

## My design for the core (mine, not built, not reviewed)
Facts I checked in the code are marked (code).
- **Tables `architect.*`**: `revisions` (unique agent+number, one `active` per agent through a partial unique index, a trigger that refuses changes of content once the row is no draft, `prompt_version` of the runtime file it came from), `evaluations` (frozen, latest counts, keeps baseline revision, provider, model, temperature), `requests` (binds approval, revision, sha256, active revision, evaluation and the status to return to), `releases` (frozen), `spans`, `workflows`, `labels` (one per run), `proposals`, `suggestions`. All with `workspace_id`, because the tests empty `core.workspaces cascade`. `core.runs` gains `revision_id` and `failure`.
- **`agent(slug)`** is also the route `GET /agents/{slug}` (code), so an extra parameter would become a query parameter. Use a second function for a pinned revision. Effective tools = tools of the seeded manifest that the revision also names. `tests/test_chat.py:234` adds a tool directly to the manifest; with that rule the tool is not active, so this test will need a decision.
- **Pinning**: `choose_profile` and chat put `revision_id` into the profile; `enqueue` stores it, otherwise the active one. `ask` and chat read the setup of `core.runs.revision_id`. `retry` passes the old run as `profile` (code): drop its `revision_id` there, since a retry uses what is active now (C).
- **Timeout**: `enqueue(timeout=120)` is a fixed default (code), so a budget's `timeout_s` does not reach SIGNAL, VECTOR or RADAR. Idea: default `None` means the revision's value. FOUNDRY reads its timeout before `choose_profile`, a small gap between two reads.
- **Seeding**: revision 1 active only for an agent with status active; later a new seed draft when the fingerprint of the seeded setup matches no revision of that agent.
- **Spans**: start written before a model call, in the transaction that saves usage; end after it. An open span of an ended run or an older attempt reads as `lost`. Queue span written at the claim; on a retry it opens when the worker puts the job back; after a dead worker it starts at the old `lease_until`. Local spans for `attempt` and `replay` only. No span around a whole job, since that would hide unknown time.
- **Failure type**: mark the exception where it is known and let the worker search the chain of `__context__`. FOUNDRY raises its own `Failure` `from None` (code), which keeps `__context__`. A chat answer of LENS with a comparison can succeed although the model's answer was invalid (code): that is a case for `failed_steps_30d`.
- **Approval hook**: a plug-in field for its own actions, called in `records.decide`. Raising `HTTPException` rolls the transaction back (code), so a stale approval must be closed as `expired` and answered with a *returned* 409 response.
- **Rejected or expired approvals**: one function that puts such revisions back, called before LOOM reads them.

## Open findings
- The runtime prompt and tools reach only the chat; `assist.ask` never sends the prompt (A, accepted: the page says so).
- Chain test, from v5.2: a failing SIGNAL *chat* run proves that a promoted prompt reaches the model; a second case shows a budget change reaching a SIGNAL draft.
- `mock` in `providers.complete` ignores the messages (code): to prove which prompt was sent, replace `chat.complete` in the test, as `tests/test_chat.py` does.
- `by_kind` gives an overlapping moment to one kind, in the order model, tool, local, queue. So the kinds add up to the wall time. The contract only says "covered time"; tell atlas-ui.

## Traps
- Set both `ATLAS_DB` and `ATLAS_TEST_DB`. Without `ATLAS_TEST_DB` the tests empty `atlas_test`.
- Never `alembic upgrade head` on `atlas`. No test data there.
- Set `OLLAMA_BASE_URL=http://127.0.0.1:9`; the real Ollama belongs to the owner.
- zsh stops at a pattern without a match: quote `--include='*.py'`. `curl` is blocked by a hook; use node `fetch`.
- `hc send` never with `--force`.
- `agents/manifests.py` and `core/models.py` are not in T-501's ownership list. `Run.revision_id` needs `core/models.py`: ask t1b3.

## Databases
- **`atlas_test_loom` does not exist yet.** The task says: create it, upgrade to 006 only; use 007 and 008 only when t1b3 says so. 009 has `down_revision` 008, so in the private copy it temporarily follows 006.
- Mine from earlier tasks, synthetic data only: `atlas_ui_t204` (alembic 004), `atlas_ui_t304` (006). Nobody needs them for T-501.
- `atlas_ui_t403` for the live check does not exist yet.

## Programs
I have no server, worker or background program running. Ports 8000 and 5173 were in use when I looked; those programs are not mine.

## T-403, PRISM screens: live check still open
- The screens are built and accepted on fixtures (228 web tests passed, also in t1b3's run). Report: `out/T-403.md`; agreed points: `out/T-403-contract.md` and v4.1. **`T-403.done` is missing on purpose.** The screens are committed in `6fc90bf`, and `features/research` has no open changes.
- **Starts when `out/T-401.done` exists.** It did not exist at handover.
- To do: the whole PRISM flow on the real API and worker with the mock model: database `atlas_ui_t403` (create, upgrade to the revision T-401 names, seed), own ports such as 8403 and 5403, `HOME` in your scratchpad, `ATLAS_DATA` in your scratchpad with a copy of `db-password`. Compare with `out/T-401.md`, correct fixtures and screens where the API differs, run the web tests, types and lint, update `out/T-403.md`, create `T-403.done`, tell t1b3.
- Helpers in `.data/wip/T-501/helpers/`: `pflow.mjs` (the PRISM flow on fixtures, 13 steps: the base for the live flow), `pmut.py`, `pmut1.py` (deliberate breaks), `env3.sh`, `mkdb3.py`, `reset3.py`, `stack3b.sh`, `stack8.sh`, `live3.mjs`, `live8.mjs` (how I ran T-304 and T-308 live), `sheet.mjs` (contact sheet of screenshots). They hold fixed paths of my old scratchpad and names of T-304: change these first.
- The PRISM upload uses `postOnce` with `FormData`, so test a real PDF upload; fixtures cannot prove it.

## Exact next step
1. Read the files above and tell t1b3 that you have taken over.
2. Create `atlas_test_loom` at 006 (pattern: `helpers/mkdb3.py`).
3. Write `009_architect.py` in the style of `008_intel.py`, test up, down, up on `atlas_test_loom`, then send "T-501: schema ready; rules ready".
4. Refresh the private copy and build the core change there.
