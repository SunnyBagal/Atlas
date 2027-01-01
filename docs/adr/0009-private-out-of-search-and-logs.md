# 0009: Private material stays out of search and logs

## Context
The owner stores private tasks, private commitments, private memories, career contacts and compensation, private ideas, research notes, and interview quotes alongside shareable work. Activity logs, global search, LOOM traces, and cross-agent handoffs would leak private text if not filtered at every boundary.

## Decision
Exclude private records from search, activity summaries, agent chat contexts, Home summaries, LOOM trace spans, and cross-agent shares:
- `core.memories` with `sensitivity = 'private'` are excluded from `retrieve()` and `GET /api/search`, and `named()` logs them as `"Private memory"` in `core.activity` rather than their subject (`core/records.py`). The owner's own `GET /api/memories/export` still includes them.
- Agent-level private items (HELM private tasks/commitments, VECTOR contacts/compensation/resume text, SIGNAL private/undecided ideas, PRISM private notes/annotations, RADAR private evidence/feedback) are omitted from chat contexts, shared artifacts, and search (RADAR shows private items only as counts).
- LOOM trace spans (`core/jobs.py`) store only fixed step labels from code, never owner messages, model output, or provider text.
- Shared `core/secrets.py` detects and masks known key, token, contact, and local-path patterns before sensitive text leaves boundaries, while documenting that pattern matching cannot catch every secret.

## What it costs
- Global search cannot find private memories or private agent records by text.
- Activity entries for private items are intentionally generic (`"Private memory"`), making audit trails less descriptive for those records.
- Every new query, summary, or handoff endpoint must remember to filter private flags (missing filters caused audit finding F-1 before commit `02647bb`).

## What was turned down
- **Relying on prompt instructions alone to hide private data:** turned down; private records are filtered in SQL and Python before context or search responses are built.
- **Storing full prompts and outputs inside LOOM traces:** turned down so performance traces do not duplicate private conversation text.

## Where in the code
- `apps/api/src/atlas/core/records.py` (`named`, `retrieve`, `search`)
- `apps/api/src/atlas/core/secrets.py`
- `apps/api/src/atlas/core/jobs.py`
- `apps/api/src/atlas/agents/helm/journal.py`
- `apps/api/src/atlas/agents/signal/ideas.py`
- `apps/api/src/atlas/agents/prism/reading.py`
- `apps/api/src/atlas/agents/radar/feedback.py`
- `apps/api/tests/acceptance_phase7/test_cross_agent_journeys.py`
