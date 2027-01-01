# ATLAS

A local-first personal AI workspace for one person. Nine specialist agents share one app, one API and one database, and your data stays on your computer unless you choose otherwise.

**Status: in development.** FORGE, LENS, VECTOR, HELM, SIGNAL and FOUNDRY work today. The other three agents are planned and say so in the app.

| Agent | Purpose | Status |
|---|---|---|
| FORGE | Learn PyTorch and LLM evaluation: 8 lessons, 16 exercises, sandboxed Code Lab, spaced review | Working |
| LENS | Compare two AI systems on the same cases and apply a locked release rule | Working |
| HELM | Goals, tasks, day plans and weekly reviews | Works |
| VECTOR | Job matching, applications, resumes and interviews | Works. Text written by a real model is experimental |
| SIGNAL, FOUNDRY | Content and building | Working. Not yet tried with a real model, apart from one test request |
| PRISM, RADAR, LOOM | Research, product, agent design | Planned |

## What makes it different
- **Evidence, not claims.** A skill counts as independent only after you pass hidden tests without help.
- **A gate the model cannot talk its way past.** LENS computes the release decision in code. Model text that disagrees is discarded.
- **You approve sharing.** One agent can read another's work only after you approve that exact item.
- **Local models by default.** Hosted providers stay off until you add a key and enable them.

## Run it
Needs macOS on Apple silicon, PostgreSQL 17 with pgvector (Homebrew), [uv](https://docs.astral.sh/uv/), Node and pnpm. [Ollama](https://ollama.com) is optional and adds real local model replies.

```sh
scripts/dev.sh
```

Open the address it prints. Settings are optional; see `.env.example`.

`infra/compose.yaml` runs the same services in Docker. The Code Lab does not run code there, because its isolation uses the macOS sandbox.

## Layout
- `apps/api`: FastAPI, PostgreSQL, background worker
- `apps/web`: React interface
- `curriculum`: lessons, exercises and their validator
- `experiments/blood`: optional scorer written in Blood, checked against the Python reference
- `tests/e2e`: Playwright tests
- `.orchestration`: architecture, API contract, decisions and task records

## Known limits
- The Code Lab sandbox is for your own code. It is not proven safe against a determined attacker.
- Practice results are self-run and not proctored.
- Hosted model providers are implemented but untested against the real services.
