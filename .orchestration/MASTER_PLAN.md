# Master plan
Spec: `Atlas_build/` plus the owner's master prompt (2026-12-31). Phases, each ending in a verified vertical workflow:
0 Discovery and contracts · 1 Shared foundation · 2 FORGE + LENS (highest priority) · 3 VECTOR + HELM (artifact -> evidence -> follow-up handoff) · 4 SIGNAL + FOUNDRY · 5 PRISM + RADAR · 6 LOOM on real traces · 7 System verification, backup/restore, docs, Blood analysis.
A phase closes only when its workflow runs UI -> API -> DB -> worker -> artifact -> reload, another agent has reviewed it, and no P0/P1 is open.

Spec issues resolved: folder is `Atlas_build` (prompt says Atlas); `/eval` and `/learn` domain names kept under `/api`; web port conflict (D3); spec asks consent before installing compilers, the owner's prompt asks for a Blood build, resolved by D7; `packages/ui` dropped (D2).
Risks: RAM with several agents, local model quality for structured output, `sandbox-exec` deprecation, Blood pre-alpha churn, disk at 91%.
