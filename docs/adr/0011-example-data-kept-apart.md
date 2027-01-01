# 0011: Example data kept apart

## Context
A new user needs synthetic tutorial data (such as LENS's 5-case paired replay dataset and optional agent demos) to try workflows without polluting real personal metrics or risking real records during a demo reset.

## Decision
Tag synthetic sample records with `is_demo = true` in the database. Exclude `is_demo` records from personal metrics (HELM weekly reviews, VECTOR pipeline statistics, SIGNAL analytics). Provide one reset command (`scripts/reset-demo.sh` -> `apps/api/src/atlas/demo.py`) that clears demo rows across HELM, SIGNAL, RADAR, and LENS and reseeds the LENS tutorial dataset while preserving all owner records, edits, and run history.

## What it costs
- Every new analytics or summary query must filter `where not is_demo` (missing filters caused audit finding F-3 before commit `02647bb`).
- If the owner adds a second version or runs an evaluation against the LENS tutorial dataset, `demo.reset()` leaves that dataset intact rather than deleting run history.
- Adding demo seeders for another agent requires registering its `clear_demo` function in `apps/api/src/atlas/demo.py`.

## What was turned down
- **Wiping or recreating the whole database to reset sample data:** turned down so resetting demo items never destroys owner work.
- **Counting demo items in personal metrics:** turned down because synthetic rows distort completion rates, application funnel rates, and post engagement.

## Where in the code
- `apps/api/src/atlas/demo.py`
- `scripts/reset-demo.sh`
- `apps/api/src/atlas/agents/helm/journal.py`
- `apps/api/src/atlas/agents/vector/applications.py`
- `apps/api/src/atlas/agents/signal/publishing.py`
- `apps/api/tests/acceptance_phase7/test_shared_foundation_gaps.py`
