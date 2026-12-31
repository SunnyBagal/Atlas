# Task board
| ID | Description | Pri | Worker | Depends | Owns | Accept | Status | Evidence | Blockers |
|---|---|---|---|---|---|---|---|---|---|
| T-100 | Architecture, contracts, reference scorer | P0 | orchestrator t1b3 | - | .orchestration, lens_scorer.py | Golden fixture exact | VERIFIED | 18 pytest passed 2026-12-31 | - |
| T-101 | Backend foundation, LENS, FORGE, runtime | P0 | atlas-backend t1b4 | T-100 | apps/api, infra, scripts | tasks/T-101.md | IN_PROGRESS | - | B1 permission prompt |
| T-102 | Design system, shell, FORGE + LENS UI | P0 | atlas-ui | T-100 | apps/web | tasks/T-102.md | IN_PROGRESS | - | live API from T-101 |
| T-103 | Arch review, Blood scorer + benchmark, e2e harness | P1 | atlas-qa t1b5 | T-100 | experiments, benchmarks, tests | tasks/T-103.md | VERIFIED | Orchestrator: golden exact, 600 fresh mutated cases 0 mismatches, p50/p95 recomputed from raw data | e2e not yet run against a live app (T-106) |
| T-104 | FORGE curriculum | P0 | atlas-curriculum | T-100 | curriculum | tasks/T-104.md | IN_PROGRESS | - | - |
| T-106 | UI-driven e2e, independent curriculum review | P1 | atlas-qa t1b5 | T-103 | tests, docs/testing | tasks/T-106.md | IN_PROGRESS | - | live runs need T-101 M3/M4 |
| T-105 | Integrate wave 1, cross-review, phase 2 gate | P0 | orchestrator | T-101..104 | root files | Phase 2 workflows live | BACKLOG | - | - |
| T-2xx | Phases 3-7 | P1 | tbd | T-105 | tbd | MASTER_PLAN | BACKLOG | - | - |
