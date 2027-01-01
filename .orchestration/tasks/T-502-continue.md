# T-502, continued: LOOM screens (phase 6, P0). New session, you take over from atlas-ui
Worker name: atlas-loom-ui. Orchestrator: `t1b3` (send: `hc send t1b3 '...'`).
**Read, in this order:** `tasks/COMMON.md`, `tasks/T-501.md` (it holds T-502), `out/HANDOFF-T-502.md` (state, half-done parts, traps, code to reuse), `API_CONTRACTS.md` from "v5: phase 6" to the end (later points win), `out/T-502-contract.md`, `out/T-501-contract.md`, `Atlas_build/modules/09-agent-architect.md`. For the look: `features/intel/` and `features/build/`.
**State:** types, calls and sample data exist. There are no screens, and no test covers LOOM. Skip T-404 in the handoff: another session does the RADAR live check and owns `features/intel/`, `api/intel.ts`, `fixtures/intel.ts` and their tests.
**You own in `apps/web`:** `features/architect/`, `api/architect.ts`, `fixtures/architect.ts`, `test/architect.test.tsx`, and the shared app files as far as LOOM needs them (`app/workspaces.ts`, `app/overlays.tsx`, `app/hooks.ts`, `fixtures/core.ts`, `fixtures/server.ts`, `scripts/shots.mjs`, `scripts/flows.mjs`, `test/axe-core.test.tsx`). Leave `features/research/` and `ApprovalDetail` alone. Shared files: small edits, and re-read before each one.
**Do, in this order**
1. Fix the known differences between the sample data and the contract, listed in the handoff, with tests.
2. Build the tabs Registry, Workflow, Traces, Versions, Experiments, Releases.
3. Tests for LOOM, the v5 chain in `flows.mjs`, keyboard and axe checks.
4. Look at screenshots at 1440x900, 1280x800, 1024x768 and 390x844 yourself and correct what you see. Premium and restrained; every control real; unknown is "unknown", never 0; an unavailable control says why.
"Points the screens must show" in the handoff are acceptance criteria. Split your long checks into parts that run at the same time, but keep the memory of 16 GB in mind.
**Live run** comes when I say that T-501's core has landed. Before it, write `out/T-502.md` marked "on sample data" and tell me; `T-502.done` only after the live run. Never use the database `atlas` or the ports 8000, 5183 and 5173.
No commit, no push, no other agents.
