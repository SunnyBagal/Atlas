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
