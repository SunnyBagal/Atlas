# Task board
| ID | Description | Pri | Worker | Depends | Owns | Accept | Status | Evidence | Blockers |
|---|---|---|---|---|---|---|---|---|---|
| T-100 | Architecture, contracts, reference scorer | P0 | orchestrator t1b3 | - | .orchestration, lens_scorer.py | Golden fixture exact | VERIFIED | 18 pytest passed 2026-12-31 | - |
| T-101 | Backend foundation, LENS, FORGE, runtime | P0 | atlas-backend t1b4 | T-100 | apps/api, infra, scripts | tasks/T-101.md | COMPLETED | F1 fixed: 15/15 solutions pass in the app sandbox; ruff and mypy clean; M5 chat runs on local models | P1: G1 gate advice, G2 default models, G3 forged results. Then G4-G6, F2, F4 |
| T-102 | Design system, shell, FORGE + LENS UI | P0 | atlas-ui | T-100 | apps/web | tasks/T-102.md | COMPLETED | - | live API from T-101 |
| T-103 | Arch review, Blood scorer + benchmark, e2e harness | P1 | atlas-qa t1b5 | T-100 | experiments, benchmarks, tests | tasks/T-103.md | VERIFIED | Orchestrator: golden exact, 600 fresh mutated cases 0 mismatches, p50/p95 recomputed from raw data | e2e not yet run against a live app (T-106) |
| T-104 | FORGE curriculum | P0 | atlas-curriculum t1b7 | T-100 | curriculum | tasks/T-104.md | VERIFIED | Orchestrator: validate.py OK (8 lessons, 16 exercises); 14 of 15 solutions pass in the app sandbox | last one is backend bug F1; six lessons await T-107 |
| T-106 | UI-driven e2e, review of two lessons | P1 | atlas-qa t1b5 | T-103 | tests, docs/testing | tasks/T-106.md | VERIFIED | No user step uses the API directly; findings fixed in curriculum | live run is in T-107 |
| T-107 | Independent backend and lesson review, live e2e | P0 | atlas-qa t1b5 | T-101 M4 | tests, docs/testing | tasks/T-107.md | COMPLETED | - | - |
| T-105 | Integrate wave 1, cross-review, phase 2 gate | P0 | orchestrator | T-101..104 | root files | Phase 2 workflows live | COMPLETED | - | - |
| T-201..T-209 | Phase 3: VECTOR, HELM, chain, reviews and fixes | P0 | vector, helm, ui, curriculum, qa | T-105 | see tasks/ | T-208 passes | COMPLETED | out/T-201 to T-209; AGY: 10/10 e2e twice, 0 P0-P2 | - |
| T-301 | SIGNAL backend | P0 | atlas-helm t1b9 | phase 3 | agents/signal, 005 | tasks/T-301.md | COMPLETED | - | - |
| T-302 | FOUNDRY backend | P0 | Codex t1b4 | phase 3 | agents/foundry, 006 | tasks/T-301.md | COMPLETED | - | - |
| T-305 | FOUNDRY summaries, chat and model suggestions | P1 | Codex t1b4 | T-302 | agents/foundry | tasks/T-305.md | COMPLETED | - | - |
| T-306 | FOUNDRY text filter keeps ordinary words | P2 | Codex t1b4 | T-305 | agents/foundry | tasks/T-306.md | COMPLETED | - | - |
| T-307 | Phase 4 review and acceptance | P0 | AGY t1b5 | T-301, T-305 | tests/acceptance_phase4 | tasks/T-307.md | COMPLETED | - | - |
| T-308 | Show the full shared text before approval | P1 | atlas-curriculum t1b7 | T-305 | ApprovalDetail in app/pages.tsx | tasks/T-308.md | COMPLETED | - | - |
| T-309 | FOUNDRY suggestions: privacy template, unchanged values | P2 | atlas-vector t1b8 | T-306 | agents/foundry | tasks/T-309.md | COMPLETED | - | - |
| T-310 | SIGNAL number checks and deleting wrong records | P2 | atlas-helm t1b9 | T-307 | agents/signal | tasks/T-310.md | COMPLETED | - | - |
| T-312 | Last round on SIGNAL number rules | P2 | atlas-helm t1b9 | T-311 | signal/claims.py | tasks/T-312.md | COMPLETED | - | - |
| T-303 | SIGNAL screens | P0 | atlas-ui t1b6 | phase 3 | apps/web | tasks/T-303.md | COMPLETED | - | - |
| T-304 | FOUNDRY screens | P0 | atlas-curriculum t1b7 | phase 3 | features/build | tasks/T-303.md | COMPLETED | - | - |
| T-401 | PRISM backend | P0 | Codex t1b4 | phase 4 | agents/prism, 007 | tasks/T-401.md | COMPLETED | - | - |
| T-402 | RADAR backend | P0 | atlas-helm t1b9 | phase 4 | agents/radar, 008 | tasks/T-401.md | COMPLETED | Orchestrator: about 90 own examples, 3 rule faults found and fixed; 207 + 50 tests pass | - |
| T-403 | PRISM screens; live check | P0 | atlas-prism-live t1bv | T-401 | features/research | tasks/T-403.md, tasks/T-403-live.md | COMPLETED | Checked on the real API, 65 of 65 steps. Orchestrator: readable text for shared reviews and plans, an experiment that never ran cannot be finished | - |
| T-404 | RADAR screens | P0 | atlas-radar-live t1br | phase 4 | features/intel | tasks/T-403.md | COMPLETED | Checked on the real API, 8 faults fixed. Orchestrator: links open the exact request, small text faults | - |
| T-405 | Shared model helper, number rules, follow-ups | P1 | atlas-vector t1b8 | phase 4 | core/assist.py, core/numbers.py | tasks/T-405.md | COMPLETED | - | - |
| T-406 | PRISM: PDF text, arXiv, citations | P0 | atlas-vector t1b8 | T-405 | prism/extract*, arxiv, citations | tasks/T-406.md | COMPLETED | Orchestrator: hostile PDFs, feeds and citations, no fault; 107 tests pass. No real arXiv answer tried | - |
| T-407 | Phase 5 review and acceptance | P0 | AGY t1b5 | T-401, T-402 | tests/acceptance_phase5 | tasks/T-407.md | COMPLETED | - | 34 tests; 2 more faults found and fixed |
| T-501 | LOOM backend and active revisions in the core | P0 | atlas-loom t1bp | contract v5 | agents/loom, 009, parts of core | tasks/T-501.md | COMPLETED | Orchestrator: own hard examples, one fault fixed (broken characters in tool names), 3 tests added | - |
| T-502 | LOOM screens | P0 | atlas-loom-ui t1bq | contract v5 | features/architect | tasks/T-501.md | COMPLETED | Checked on the real API with a fake model. Orchestrator: looked at the pages, one word for versions | - |
| T-503 | Phase 6 review and acceptance | P0 | AGY t1b5 | T-501 | tests/acceptance_phase6 | tasks/T-503.md | COMPLETED | AGY: 10 tests, 2 faults found; fixed by the orchestrator | - |
| T-601 | Backup and restore | P0 | AGY t1b5 | - | scripts/backup.py, restore.py | tasks/T-601.md | COMPLETED | Orchestrator: 2 faults fixed, tests pass, live database backed up and checked. Restore of the real data: phase 7 | - |
| T-701 | Redesign, part 1: design system, app frame, Home, HELM | P0 | atlas-design | owner request 2027-01-01 | styles, ui, shell, features/home, features/chief | tasks/T-701.md | COMPLETED | Orchestrator: two rounds by eye, dark and light; dropdown arrows in light fixed | - |
| T-702 | Redesign, part 2: all other workspaces | P0 | atlas-look-a, atlas-look-b | T-701 | features/{forge,lens,career,content}, app/pages.tsx; features/{build,research,intel} | tasks/T-702.md | COMPLETED | 312 web tests, 17 flows, 258 screens, 49 pages on the real API | 28a5bad |
| T-801 | Audit against the specification, all agents | P0 | AGY t1b5 | T-702 | tests/acceptance_phase7 | tasks/T-801.md | COMPLETED | 93 requirements: 64 met, 12 partly, 8 not, 9 changed by decision. Orchestrator fixed F-1 to F-4, all 2158 backend tests pass | - |
| T-803 | Evaluation cases for 5 agents, axe checks on real pages | P1 | AGY t1b5 | T-801 | tests/evals, tests/e2e/specs/05, intel.test.tsx | tasks/T-803.md | COMPLETED | Page checks accepted; scoring passed 4 of 6 wrong answers of the orchestrator, see T-804 | - |
| T-804 | Evaluation scoring that tells good from bad answers, 93 cases | P1 | AGY t1b5 | T-803 | tests/evals, scripts/agent-evals.py | tasks/T-804.md | COMPLETED | 93 cases; wrong answers refused, good ones in other words need a reader | - |
| T-802 | Use ATLAS like its owner on the real API | P0 | atlas-walk | T-702 | apps/web small fixes | tasks/T-802.md | COMPLETED | Whole day on the real API; 15 faults fixed, backend ones to T-805. 330 web tests, 17 flows | - |
| T-805 | Backend faults found by a day of use | P0 | Codex t1b4 | T-802 | apps/api/src, migration 010 | tasks/T-805.md | COMPLETED | 2,169 backend tests, 331 web tests, 17 flows; owner choices in the roadmap kept | - |
| T-806 | Decisions, known limits, README | P1 | AGY t1b5 | T-805 | README.md, docs | tasks/T-806.md | COMPLETED | 11 decisions, known limits, README checked against the code | - |
| T-6xx | Phases 6-7 | P1 | tbd | phase 4 | tbd | MASTER_PLAN | BACKLOG | - | - |
