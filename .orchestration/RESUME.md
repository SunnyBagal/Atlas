# Resume here
Herdr is the `hc` CLI. Run `hc ls`, then read `TASK_BOARD.md`, `FILE_OWNERSHIP.md`, `API_CONTRACTS.md` (v3) and `out/`.
State 2027-01-01: phases 1 to 4 closed. Phase 5 (PRISM, RADAR) starts with its contract.
If the Claude workers are gone: start new ones with `hc run --bg --name ... --cwd /Users/sunny/atlas -- claude --permission-mode auto "..."` and point them at their brief and the files on disk.
Next: write contract v4 (PRISM, RADAR), then briefs T-401 and following. Small follow-ups from phase 4 are in PROGRESS.md.
Databases: `atlas` is live at 006; backup from before in `.data/backups/` (compared table by table). `atlas_before_phase3` is the old one, kept. Others are for tests.
- Commits (owner, 2027-01-01): normal size, one per finished piece of work with its tests, report and records. No micro commits and no separate bookkeeping commits.
