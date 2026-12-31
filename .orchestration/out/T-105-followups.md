# Follow-ups from T-105 for atlas-ui (after the current T-203 step; before T-203 is done)
All in `out/T-105.md`, section 5, with file:line. P2, please fix with a test each:
1. Reloading or reopening the assistant during a chat run loses the live run. On load, continue any run of the session that is not finished.
2. The Artifacts agent filter only filters the first 100 rows. Use the API's `?agent=`.
3. Enter submits a form while a request is already running (sign-in and approvals).
4. Two tabs: after a 409, a refetch silently discards the unsaved contract draft. Keep the text and offer to reload.
P3 items: fix when small, otherwise list them in the report.
