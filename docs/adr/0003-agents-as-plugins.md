# 0003: Agents as plugins

## Context
ATLAS has nine specialist agents. Each agent needs HTTP routes, background job handlers, chat contexts, read-only chat tools, Home next-action suggestions, and approval callbacks without turning shared core files into a tangle of agent-specific branches.

## Decision
Define a frozen `Plugin` dataclass in `atlas.agents.plugin` that exposes each agent's `router`, `jobs`, `retries`, `contexts`, `tools`, `instructions`, `next_actions`, and `decisions`. Core modules (`main.py`, `worker.py`, `core/chat.py`, `core/records.py`, `agents/manifests.py`) discover and dispatch through `plugins()`.

FORGE and LENS were built first and remain wired directly in core modules; the seven later agents (HELM, VECTOR, SIGNAL, FOUNDRY, PRISM, RADAR, LOOM) register through `plugins()`.

## What it costs
- Two wiring styles exist side by side: direct imports for FORGE and LENS, and `Plugin` registration for the other seven agents.
- `plugins()` uses late imports inside the function to avoid circular imports with `atlas.core` modules.
- Adding a new agent still requires adding its entry to `MANIFESTS` and `plugins()`.

## What was turned down
- **Editing core routers and dispatchers for every new agent:** rejected so new agents stay self-contained under `apps/api/src/atlas/agents/<slug>/` without editing `core/chat.py` or `worker.py`.
- **Dynamic filesystem discovery of third-party plugins:** reason not recorded.

## Where in the code
- `apps/api/src/atlas/agents/plugin.py`
- `apps/api/src/atlas/agents/manifests.py`
- `apps/api/src/atlas/main.py`
- `apps/api/src/atlas/worker.py`
- `apps/api/src/atlas/core/chat.py`
