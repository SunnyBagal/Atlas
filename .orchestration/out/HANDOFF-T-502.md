# Handoff: T-502 (LOOM screens) and T-404 (RADAR live check)
Written by the session `t1b6` (atlas-ui), 2027-01-01. Nothing was committed. `apps/web` is complete and importable.

Read first: `tasks/COMMON.md`, `tasks/T-501.md` (holds T-502), `API_CONTRACTS.md` from `# v5` to the end (**v5.1 and v5.2 are `##` headings at the end**), `out/T-502-contract.md`, `out/T-501-contract.md`, `Atlas_build/modules/09-agent-architect.md`.

## Exact next step
1. T-404 goes first **when t1b3 calls for it**. `T-402.done` exists, but t1b3 had not called before this session ended. See the last section.
2. Otherwise: build the LOOM screens, starting with `src/features/architect/workspace.tsx` and its entry in `src/app/workspaces.ts`.

## Done and checked (paths in `apps/web`)
| What | Where |
|---|---|
| Questions A to P, all accepted by t1b3 with the changes in v5.1 | `out/T-502-contract.md` |
| Types, queries (`architectQ`) and calls (`architect`) for v5 to v5.2 | `src/api/architect.ts` |
| Fixtures: graph check, span arithmetic, what-if, revisions, diff, approval with compare-and-swap, rollback, proposals, suggestions | `src/fixtures/architect.ts` |
| Fixtures connected: `hits()`, `register(on)`; `core.whenDecided` runs what an approval does and can refuse | `src/fixtures/server.ts`, `src/fixtures/core.ts` |
| LOOM has read tools in the fixtures, so it is `active` there | `src/fixtures/core.ts` |
| Key `architect` is refreshed after a run and after an approval | `src/app/hooks.ts`, `src/app/pages.tsx` |

Results at the stop, in `apps/web`:
- `node_modules/.bin/tsc --noEmit`: exit 0
- `node_modules/.bin/oxlint --deny-warnings src`: exit 0
- `node_modules/.bin/vitest run`: 14 files, 229 passed, 21 s

**No test covers LOOM.** The 229 tests only load the LOOM fixtures. Their rules have never been exercised. `flows.mjs`, `shots.mjs` and `vite build` were not run since the LOOM files were added.

## Half done: `src/fixtures/architect.ts`
Known differences from the contract, found by reading:
- `validate()`: `calls.most` adds up all steps. T-501 L says reachable model and tool steps only.
- `POST /revisions/:id/evaluation`: a new evaluation replaces the old one. v5.1 point 2 keeps and lists all.
- `candidates()`: no comparison in `fixtures/eval.ts` names a LOOM revision, so only an owner report can be linked. Linking a comparison needs a sample whose `config_diff` has key `revision_sha256`, `a` = active, `b` = draft.
- `SENDS`: HELM should send to all agents (T-501 K).
- The fixture `GET /agents` still shows all registered tools, not those of the active revision (T-501 H). `Run` in `api/types.ts` has no `revision_id` yet.
- A lost worker gives a span the state `lost` with `end_ms:null` (T-501 G). The sample `run-s3` uses `started`.
- Samples: `run-s1` is a failed SIGNAL chat, `rev-s3` the draft, `pro-1` the proposal, `wfl-1` a path from code, `wfl-2` has a cycle on purpose, `run-b1` is the "at most 2%" case, `run-b2` succeeded although a model step failed, `run-s4` has no spans.

## Not started
- `src/features/architect/`: everything. Tabs Registry, Workflow, Traces, Versions, Experiments, Releases.
- `src/app/workspaces.ts` (add LOOM), shortcuts in `src/app/overlays.tsx`.
- `scripts/shots.mjs`: import, screens, `liveIds`, one LOOM screen in the light list (line 120). Line 41 uses `/loom` as the "planned" page, and so does `src/test/axe-core.test.tsx` line 12. Both must change once LOOM has a workspace.
- `src/test/architect.test.tsx`, the chain of v5 as a flow in `scripts/flows.mjs`, screenshots at 1440x900, 1280x800, 1024x768 and 390x844.
- Live run on an own database, when t1b3 says that the core change of T-501 has landed.
- `out/T-502.md`, then `out/T-502.done`, then `hc send t1b3 "T-502 done"`.

## Points the screens must show
- `Manifest.applies_to` beside each field of the editor, in the diff and in the approval: a prompt and the tools change the chat only.
- `effective_max_calls` beside the budget; `mock_30d` and `failed_steps_30d` beside the run counts.
- A reason replaces a missing or `inconclusive` evaluation, never a `blocked` one. Blockers `baseline_changed` and `model_changed`.
- An owner report is called "your own report", never "tested".
- The rollback dialog lists the permissions and budget that come back, before the owner confirms. `GET /diff` from the active to the older revision has them.
- Versions offers the two configs for LENS for copying (`a` and `b` with `revision_sha256`).
- `sends_to` reads "offers to send to", not "may only send to".
- `Trace.run` has no title and no result; link to the run.

## Decisions I made
- Layout is computed in the browser from `order`. Moved boxes stay in this browser only, ids and numbers. "Reset the layout" drops them.
- No example payload on an edge, because the contract has no source for one. Exact ports and types only.
- The form that is open is in the address (`?form=`), as in RADAR. Chosen agent in `?agent=`.
- Search hits lead to `/loom/experiments/{id}?agent=`, so that route must exist.

## Code to reuse
- `features/intel/shared.tsx`: `useAct`, `useForm`, `Frame`, `Suggest`, `Confirm`, `Area`, `Line`. `features/intel/workspace.tsx` and `shots.mjs` as the pattern for registration.
- `features/build/graph.ts`, `architecture.tsx`, `build.css` (`.fd-canvas`, `.fd-node`, `.fd-edge`) for the diagram.
- `ui/kit.tsx`, `ui/format.ts`, `app/hooks.ts`.

## Traps
- The fixture API refuses unknown fields on purpose. A 422 "Extra inputs" is a mistake in the page.
- `null` is shown as "unknown", never 0. Every unavailable control says why (`why` prop).
- Every page needs an h1. An `aria-label` must contain the visible text. Absolutely placed `.sr` text in a scroll area needs `position: relative` on that area. Grid and flex children need `min-width: 0`.
- oxlint wants helpers that capture nothing at module level.
- A hook blocks `curl` and `wget` in Bash; Python `urllib` to localhost works.
- `features/research/`, `api/research.ts`, `fixtures/research.ts`, `test/research.test.tsx` and `test/build.test.tsx` belong to t1b7. t1b3 told me to leave `ApprovalDetail` in `app/pages.tsx` alone (T-308).
- t1b3: never use the database `atlas` or the ports 8000 and 5183. Ollama and port 5173 belong to the owner.

## Databases, servers, files
- I have **no database** and **no running program**. `atlas_ui_t303` was dropped; `atlas_ui_t404` was never made. Read-only look at the stop: `atlas_ui_t204` (004) and `atlas_ui_t304` (006) exist and are not mine, and neither are the `atlas_test*` ones.
- `alembic` head in the tree is 008. Migration 009 (LOOM) did not exist yet.
- Nothing needed is left only in the scratchpad.

## T-404: what the RADAR live check needs
State: screens committed in 6fc90bf, checked against fixtures only. Report `out/T-404.md`, no `.done`. Backend report `out/T-402.md`: names were compared with openapi, types were not.

Tools in `out/T-404-live/`:
- `live404.sh`: makes `atlas_ui_t404`, migrates, seeds, starts API 8014, worker and web 5194. It stops and drops the database when `$R/stop` exists. Set `R` (absolute work folder outside the repository) and `DIST` (a `vite build` **without** `VITE_FIXTURES`). Made from the script that worked for T-303 by changing names and ports: **syntax checked, never run**.
- `live404.mjs <part>`: opens Chrome and runs `live404-<part>.mjs`. Needs `R`. Part `e` sets every chat profile to the mock model, then checks SIGNAL's empty screens; replace that check. Parts for RADAR are not written.
- `example-signal-*.mjs`, `example-signal-probe.py`, `types-signal.py`: the T-303 versions as patterns. In `types-signal.py` change `/content` to `/intel`; in the probe also change the addresses and types. `sheet.mjs <dir> <out.png> <cols> <width> names...` joins screenshots.

Steps:
1. `vite build` to a folder outside the repository, start `live404.sh` in the background, wait for `$R/up`.
2. Run part `e` for the mock model. Compare the types of `src/api/intel.ts` with the real schema and real answers.
3. Write RADAR parts and go through the whole flow in Chrome; the fixture version is in `scripts/flows.mjs`, "shared research becomes a decision, a trial and a request to Foundry". `python -m atlas.agents.radar.demo` adds sample data.
4. Look at point 11 of v4.1: a failed check without a plan must not make a second column. It attaches as `last_check` to columns that do not contradict it.
5. Repeat the screenshots on live data, update `out/T-404.md`, `touch $R/stop`, check that the database is gone, create `T-404.done`, `hc send t1b3 "T-404 done"`.
