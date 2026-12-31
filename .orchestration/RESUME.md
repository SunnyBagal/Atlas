# Resume here
Herdr is the `hc` CLI (not `herdr`); read `hc --skill`. Then `hc ls`, `AGENT_ASSIGNMENTS.md`, `TASK_BOARD.md`, `out/`.
State 2026-12-31: T-103, T-104, T-106 verified. T-101 M1-M4 working with changes requested. T-102 in progress. Contracts are v1.1.
If t1b6/t1b7 are gone: start new `claude` workers with `hc run --bg --name ... --cwd /Users/sunny/atlas claude --permission-mode auto "<same one-line prompt>"`; the briefs are self-contained, tell them to continue from the files on disk.
Next: watch T-101 fixes (tasks/T-101-fixes.md G1 and G3 done; G2b, H1-H3 open), atlas-ui moving to the live API on 5183, and T-107 findings. Then T-105: rerun all curriculum solutions through run_code, run e2e live, inspect screenshots, recreate the dev database (it holds e2e records; check for owner data first), close phase 2.
Only the orchestrator commits. Ports: web 5183, API 8000, Postgres 5433.
