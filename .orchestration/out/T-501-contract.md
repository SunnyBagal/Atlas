# T-501: questions on contract v5 and v5.1, LOOM backend (from the code)

Each point has a proposal. **Bold = needs your decision before the core change.** The rest I build as written unless you object.

**A. The prompt reaches only the chat.** `core/chat.py` is the only code that sends the runtime prompt. `assist.ask` (SIGNAL, VECTOR, FOUNDRY, RADAR, soon PRISM) sends only the task text from the agent's code. So a promoted prompt would not change a SIGNAL draft, and the page would promise something untrue. Tools too are only used in the chat. Proposal: no change to `ask` now, since adding the prompt costs about 900 tokens per call out of 8,192 and changes what every agent does. Instead `Manifest.applies_to:{prompt:["chat"], tools:["chat"], model_profile:[job kinds], budget:[job kinds]}`, and the page says it next to the editor. The alternative, sending the prompt with every task, should be its own task with an evaluation.
In the chain, the change to SIGNAL is then a budget or model change, or the failing run is a chat.

**B. Landing the core change.** `core/jobs.py` will need the column `core.runs.revision_id` and the `architect` tables from 009. All agents share one working tree, and the test databases of T-401 and T-402 are at 007 and 008: the moment I save that file, their tests break. Proposal: I build the core change in a private copy of `apps/api` in my scratchpad (there 009 follows 006). In the shared tree I write only `agents/loom/`, `009_architect.py` and `tests/test_loom*`. When T-401 and T-402 are done you give the word, and I put the core files in and run all suites on my own databases at 009. Then everyone runs `alembic upgrade head`. I do not make the core tolerate missing tables: a silent fallback could hide that a promotion does nothing.

**C. Retry of an old run.** `POST /runs/{id}/retry` copies the old payload, model included. Proposal: a retry is a new run, so it uses the prompt, budget and tools that are active **now**; after a rollback nothing may run on a withdrawn setup. The model stays the one of the old run, as today, because SIGNAL, FOUNDRY and others have stored that model's name with the draft. The run shows both.

**D. The model behind a profile.** A revision names a profile such as `balanced`, but the provider and model behind it are changed in Settings. An evaluation can therefore be out of date although `sha256` is the same. Proposal: the evaluation keeps provider, model and temperature at the time of linking. If they differ at the request or approval: blocker `model_changed`, and the approval is `stale`. Changing Settings itself stays free, and each run names its real model.

**E. Failures without a type.** The worker stores `execution_error` for nearly everything. FOUNDRY and RADAR catch a failed suggestion, note the reason and pass the error on, so these runs do end as `failed` (checked). Proposal: `Run.error.code` stays as it is. A new column `core.runs.failure` holds the computed type, written by the code that knows it (`assist.ask`, `chat`, the worker). `failed_30d` counts by `status`.

**F. Owner text in `Trace.run`.** F in T-502 returns the whole `Run`. Its `title` has owner text (VECTOR: the job title of an application; LENS: the name of a contract), and `result.summary` is an answer. That breaks "no owner text in traces". Proposal: `Trace.run:{id, agent, kind, label, status, created_at, started_at, finished_at, duration_ms, provider, model, is_mock, usage, error_code|null, parent_run_id}`, `label` from a fixed list per `kind`. The page links to the run for the rest.

**G. Spans.**
- Recorded: queue, each model call, each tool call, checking of the answer, the commit. Also one local span for the jobs of FORGE (`attempt`) and LENS (`replay`), because I own their dispatch. Other code of the agents, such as `build_scan`, stays `unknown` until the plug-in measures it.
- Times come from the database clock at the claim plus a monotonic clock, so a changed system clock does not bend a trace.
- A worker that dies leaves a model call with `end_ms:null`, state `lost`. The time until the next attempt is a queue span.
- `wall_ms` runs from `created_at` to `finished_at`, queue included.
- What-if: the time that only the removed spans cover. It is an upper bound, and the text says "at most".

**H. Pinning.** `choose_profile` and `enqueue` are two reads; a promotion between them would mix two revisions. `choose_profile` therefore puts `revision_id` into the profile it returns, and `enqueue` stores that one. No agent changes. `GET /agents` and `/agents/{slug}` show the active tools, budget and profile. `Run` gains `revision_id|null`; `prompt_version` stays the runtime file the setup came from.

**I. A stale approval** answers 409 `stale` and is closed as `expired` in the same step, so the rollback of the transaction must not undo the closing. Rejecting always works, also when stale.

**J. Limits in code** (proposal): `max_calls` 1 to 20, `max_tokens` 256 to 65,536, `timeout_s` 10 to 600, prompt at most 20,000 characters. Today's setup has 4, 8,192 and 120. The preference `max_calls_per_run` (default 3) still wins over a higher budget, so I answer `effective_max_calls`. `timeout_s` applies where an agent does not set its own time (`build_scan` 45 s, FORGE exercises).

**K. `sends_to`** has no source in the plug-ins. I keep it next to `paths.py`, with a test against the types of the share routes: forge to vector, signal; foundry to signal, lens, helm, vector; prism to forge, lens, signal, radar; radar to foundry, helm; helm to all. The general route `POST /handoffs` accepts any pair with an approval, so the page says "offers to send to", not "may only send to".

**L. Calls in a workflow.** `calls.most` = sum over all reachable model and tool steps of `max_calls x (1 + retries)`. Branches are all counted, because a plan does not say which one runs.
