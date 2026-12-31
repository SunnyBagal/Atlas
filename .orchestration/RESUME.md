# PAUSED by the owner, 2026-12-31 (about 20:25)
Do not start work or message workers until the owner says to continue. Last pushed code: `8a8ab4d`.
- T-208 (AGY, t1b5): interrupted during phase 3 acceptance. No result yet. Its test API, worker and web server (8020, 5203, `atlas_qa`) are still running but idle. The message releasing part 5 is still in its input box, not read. `06-chain.spec.ts` has its uncommitted edits.
- T-209 (atlas-vector, t1b8): interrupted mid-edit. `agents/vector/**` and its tests are uncommitted and may be broken. Do not commit or run the live backend from them before T-209 is finished and tested.
- T-203, T-204, T-206, T-206b, T-207: done and committed. t1b4, t1b6, t1b7, t1b9 are idle.
- The orchestrator's live API and worker on 8000 are stopped. PostgreSQL still runs.
Next: resume t1b8, then t1b5; finish T-208; close phase 3; update README; write the phase 4 contract (SIGNAL and FOUNDRY).

# Resume here
Herdr is the `hc` CLI (not `herdr`); read `hc --skill`. Then `hc ls`, `AGENT_ASSIGNMENTS.md`, `TASK_BOARD.md`, `out/`.
State 2026-12-31: T-103, T-104, T-106 verified. T-101 M1-M4 working with changes requested. T-102 in progress. Contracts are v1.1.
If t1b6/t1b7 are gone: start new `claude` workers with `hc run --bg --name ... --cwd /Users/sunny/atlas claude --permission-mode auto "<same one-line prompt>"`; the briefs are self-contained, tell them to continue from the files on disk.
Next: watch T-101 fixes (tasks/T-101-fixes.md G1 and G3 done; G2b, H1-H3 open), atlas-ui moving to the live API on 5183, and T-107 findings. Then T-105: rerun all curriculum solutions through run_code, run e2e live, inspect screenshots, recreate the dev database (it holds e2e records; check for owner data first), close phase 2.
Only the orchestrator commits. Ports: web 5183, API 8000, Postgres 5433.

## State at 2026-12-31 19:45
- Phase 2 waits only for T-105 (AGY). Then recreate the `atlas` dev database: it holds synthetic test records; check for owner data and make a backup first.
- Phase 3 runs in parallel; contract v2 in API_CONTRACTS.md. When T-201 and T-202 finish: review, test, commit in small steps, export OpenAPI, tell the UI workers to switch to the live API, then prove the chain at the end of the contract.
- Push only `main`. Never push `backup/pre-publish` (contains the owner's email). Before each push, scan for secrets, the email and other project names.
- The owner asked for small, meaningful commits and for extra Claude panes.
- Open question to the owner: publish the full specification documents or keep them private.
