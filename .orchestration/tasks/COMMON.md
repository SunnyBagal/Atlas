# Rules for every worker
PROJECT ROOT: `/Users/sunny/atlas`. Orchestrator: terminal `t1b3`.
- Read `.orchestration/ARCHITECTURE.md`, `DECISIONS.md`, `FILE_OWNERSHIP.md`, `API_CONTRACTS.md` first. `Atlas_build/` is the read-only spec; read only the parts your brief names.
- Edit only files you own. Need a contract or shared-file change? Send it with `hc send t1b3 "<TASK>: <request>"` and continue with something else.
- Do not start other agents, commit, push, deploy, use paid APIs, send personal data anywhere, or stop processes you did not start. Port 5173 and Ollama belong to the owner. No sudo and no global installs.
- 16 GB RAM is shared by several agents: run targeted tests, stop servers you no longer need.
- Synthetic data is labelled as such. Never report a result you did not observe.
- Finish by writing `.orchestration/out/<TASK>.md` with: implemented; files; commands run and their actual results; known limitations; unresolved dependencies; integration instructions; assumptions. Mark items IMPLEMENTED, TESTED, VERIFIED, EXPERIMENTAL, MOCKED, BLOCKED or NOT IMPLEMENTED. Then create `.orchestration/out/<TASK>.done` LAST, and run `hc send t1b3 "<TASK> done"` (or `"<TASK> blocked: <reason>"`).
