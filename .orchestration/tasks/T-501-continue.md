# T-501, continued: LOOM backend (phase 6, P0). New session, you take over from atlas-curriculum
Worker name: atlas-loom. Orchestrator: `t1b3` (send: `hc send t1b3 '...'`).
**Read, in this order:** `tasks/COMMON.md`, `tasks/T-501.md`, `out/HANDOFF-T-501.md` (state, design, traps), `tasks/T-401.md` (its rules apply), `API_CONTRACTS.md` from "v5: phase 6" to the end (later points win), `out/T-501-contract.md`, `Atlas_build/modules/09-agent-architect.md`. Then the core files that T-501 names.
**State:** pure rules with 36 tests are written. Migration 009, core change, API and database are not. The tree holds uncommitted work of others: leave it alone.
**You own:** `apps/api/src/atlas/agents/loom/`, `migrations/versions/009_architect.py`, `tests/test_loom*`, and the core files named in `tasks/T-501.md`. New: also the two columns of `Run` in `core/models.py`, and `agents/manifests.py` if LOOM's own entry needs it.
**Decisions on your open points**
1. Database `atlas_test_loom`: create it and upgrade to 008 with the current 007 and 008; 009 follows 008 from the start. If 007 or 008 changes, I tell you: downgrade to 006 and upgrade again.
2. Effective tools = tools of the seeded manifest that the active revision also names. `tests/test_chat.py` near line 234 adds a tool to the manifest only: change that test so that it makes the tool active in the proper way. Keep what it proves, weaken nothing.
3. Timeout: `None` by default means the value of the revision. An explicit timeout of a job stays, capped by nothing new. Name every job whose timeout changes in your report.
4. The core change stays in `.data/wip/T-501/core` (refresh it with rsync first) until I write "land the core". T-401 is still working in the shared tree. 009 and `agents/loom/` may be written in the shared tree, but keep `loom` out of `plugins()` there until then.
**Order:** schema, five deliberate breaks for the rules, core in the private copy, API, chain test, suites of all other agents against the private copy. Send a short message at "schema ready", "core ready in the copy" and "MVP passes".
**Priorities** are those of `tasks/T-501.md`. I will test these myself with hard examples: two approvals at the same moment, a stale approval, a worker restart in the middle of a job, a prompt that tries to gain a tool, a seed after a promotion, owner text in traces.
**Finish:** `out/T-501.md`, then `out/T-501.done`, then the message. No commit, no push, no other agents.
