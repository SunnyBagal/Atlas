# Resume here
Herdr is the `hc` CLI (not `herdr`); read `hc --skill`. Then `hc ls`, `AGENT_ASSIGNMENTS.md`, `TASK_BOARD.md`, `out/`.
State 2026-12-31: phase 0 done, wave 1 (T-101..T-104) dispatched. Contracts frozen in `API_CONTRACTS.md`.
If t1b6/t1b7 are gone: start new `claude` workers with `hc run --bg --name ... --cwd /Users/sunny/atlas claude --permission-mode auto "<same one-line prompt>"`; the briefs are self-contained, tell them to continue from the files on disk.
Next: T-104 lessons 1 and 5 are reviewed and approved. t1b4 has the v1.1 contract; check BLOCKERS.md B1 if it stalls. T-103 is verified, atlas-qa is on T-106. Answer contract requests, tell atlas-ui when T-101 milestones land, then T-105 (integrate, cross-review, run e2e, commit).
Only the orchestrator commits. Ports: web 5183, API 8000, Postgres 5433.
