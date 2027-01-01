# T-404, last part: RADAR screens against the real API (phase 5, P0). New session
Worker name: atlas-radar-live. Orchestrator: `t1b3` (send: `hc send t1b3 '...'`).
**Read, in this order:** `tasks/COMMON.md`; `out/HANDOFF-T-502.md`, only the parts "Traps" and "T-404: what the RADAR live check needs"; `out/T-404.md`; `out/T-402.md`; `API_CONTRACTS.md` "RADAR `/intel`" and "v4.1 amendments: RADAR" (v4.1 wins); `out/T-404-contract.md`.
**State:** the backend is reviewed and accepted. The screens are committed but have run on sample data only.
**You own in `apps/web`:** `src/features/intel/`, `src/api/intel.ts`, `src/fixtures/intel.ts`, their tests, and the RADAR part of `scripts/flows.mjs`. Another session edits the shared app files (`app/`, `fixtures/core.ts`, `fixtures/server.ts`, `scripts/shots.mjs`): ask me before you touch these. A fault in the backend: report it with exact steps, do not change it.
**Database:** the migration folder now also holds 009 of an unfinished task. `live404.sh` must run `alembic upgrade 008`, never `head`. Own database `atlas_ui_t404`, own ports (API 8014, web 5194), `HOME` and work folder in your scratchpad. Never the database `atlas` or the ports 8000, 5183 and 5173. `OLLAMA_BASE_URL=http://127.0.0.1:9`, mock model only.
**Do**
1. The steps in the handoff: types of `api/intel.ts` against openapi and real answers, then the whole flow in Chrome.
2. Cover at least: decision with a locked hypothesis, two alternatives, good and failed page checks, cells with quotes, the matrix, prices, changes, import of 4 records from 2 origins with preview and masking, merge, split and undo, cluster, estimate, memo with the demand warning, trial to its end, decide and reopen, share with approval, inbox, suggestions with the mock model, and every error the API can answer there (409 `stale`, `locked`, `in_use`, 422).
3. Point 11 of v4.1: a failed check without a plan makes no second column.
4. Screenshots on live data at 1440x900, 1280x800, 1024x768 and 390x844. Look at each one and correct what is not premium, clear or complete. Also try long texts, 200 records, and an empty database.
5. Correct pages and sample data where the API differs; run types, lint and the web tests.
Your own test database may be dropped at the end, as the script does. If a permission prompt appears, wait for the owner.
**Finish:** update `out/T-404.md`, `touch $R/stop`, create `out/T-404.done`, then `hc send t1b3 'T-404 done'`. No commit, no push, no other agents.
