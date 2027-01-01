# 0004: Approval before work leaves an agent

## Context
Agents hold work of different sensitivity, from practice code to career records, private notes, and drafts. Letting one agent read another agent's artifacts silently would break privacy boundaries and allow unreviewed chains of actions.

## Decision
An agent can read another agent's artifact only through an explicit one-hop handoff (`hop_count = 1`) approved by the owner. Creating a handoff writes a pending `core.approvals` row bound to a SHA-256 `payload_hash` of the scope and artifact hashes, with a 24-hour expiry. On approval, `decide()` re-checks the payload hash and verifies the artifact bytes on disk. Every recipient read goes through `read_artifact()`, which checks approval status and re-verifies the file's SHA-256 bytes (failing with `403` without approval or `503` if bytes changed).

## What it costs
- Every cross-agent share adds a manual approval step in the Approvals inbox before the receiving agent can use it.
- Multi-hop forwarding is blocked (`hop_count != 1` returns `409`); each transfer needs its own approval.
- Pending approvals expire after 24 hours and must be requested again if missed.

## What was turned down
- **Automatic cross-agent database reads:** rejected so each agent sees only its own data plus explicitly approved artifacts.
- **In-place "edit" action on pending approvals:** turned down in contract v1.1 in favor of rejecting and submitting a new request with a fresh `payload_hash`.
- **Trusting stored hashes without checking file bytes:** rejected; both approval and consumer reads verify bytes on disk (including HELM's handoff-to-task creation).

## Where in the code
- `apps/api/src/atlas/core/records.py` (`read_artifact`, `transfer`, `decide`, `expire`)
- `apps/api/src/atlas/agents/helm/journal.py`
- `apps/api/tests/acceptance_phase7/test_cross_agent_journeys.py`
- `.orchestration/API_CONTRACTS.md` (v1.1)
