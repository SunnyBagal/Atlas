# 0007: Agent versions in LOOM and going back

## Context
Changing an agent's prompt, model profile, tool allowlist, or budget can silently break behavior or widen permissions while runs are in progress.

## Decision
Store each agent's editable configuration as immutable versions (`architect.revisions`) with a SHA-256 fingerprint. Only `draft` revisions can be edited; tools can only be narrowed from the agent's registered code tools (`422 unknown_tool` for unregistered names). Promoting a draft requires an owner approval bound to the draft hash, active baseline, and linked evaluation; a `blocked` evaluation cannot be overridden by a waiver reason. `swap()` changes the active version atomically under an agent lock. Each `core.runs` row pins its `revision_id` at start (`core.settings.pinned`), so in-flight and queued runs finish on the old version. Rolling back to a previously active (`retired`) version runs directly via `POST /api/architect/agents/{agent}/rollback` without a new approval, still checking `expected_active_id`, tool compatibility, and model profile existence.

## What it costs
- Promoting a change takes extra steps: create a draft, link an evaluation (or give a written reason when missing/inconclusive), and approve the request.
- An older `retired` revision cannot be rolled back to if a tool or model profile it used was later removed from the codebase or database.
- `seed.py` cannot silently overwrite an active revision once the owner has promoted one (`offer_setup`).

## What was turned down
- **Editing active prompts or budgets in place:** turned down so live runs stay pinned and changes leave an audit trail with a one-step rollback.
- **Letting a prompt or revision invent new tools:** turned down; code owns which tools exist, and revisions only select a subset.
- **Allowing a waiver reason to override a `blocked` LENS evaluation:** turned down; reasons excuse only missing or inconclusive evaluations.

## Where in the code
- `apps/api/src/atlas/agents/loom/revisions.py`
- `apps/api/src/atlas/agents/loom/store.py`
- `apps/api/src/atlas/core/settings.py` (`setup`, `pinned`)
- `apps/api/src/atlas/core/chat.py`
