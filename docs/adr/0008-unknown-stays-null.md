# 0008: Unknown values stay null

## Context
Many values in ATLAS are genuinely unmeasured or missing: hosted model pricing without a price table, unknown daily availability, zero-denominator conversion rates, missing post impressions, unmeasured payback when net weekly savings are non-positive, and negated job eligibility wording.

## Decision
Represent unknown, unmeasured, or undefined values as `null` (or explicit `"unknown"` / `"never"` states) instead of coercing them to `0`, `0%`, `$0`, or invented defaults:
- Hosted model calls leave `cost_usd` as `null` (`core/providers.py`), while local Ollama and mock runs record `0`.
- LENS reports `pass_rate`, `conditional_pass_rate`, and bootstrap confidence intervals as `null` when denominators are zero or fewer than 20 independent matched groups exist (`agents/lens/scoring.py`).
- HELM treats `null` availability as unknown and returns a rough plan with `capacity_minutes: null` and unscheduled start times (`agents/helm/planner.py`).
- VECTOR keeps zero-denominator rates as `null` and maps negated or exclusion job wording to `eligibility: "unknown"`, capping recommendations at `investigate` (`agents/vector/applications.py`, `agents/vector/eligibility.py`).
- SIGNAL keeps missing post impressions and engagement as `null` and refuses format comparisons with fewer than 5 measured posts per side (`agents/signal/metrics.py`).
- RADAR reports `break_even_weeks` as `null` with verdict `"never"` when net weekly savings are zero or negative (`agents/radar/rules.py`).

## What it costs
- Every API schema, calculation, and UI view must handle `null` explicitly instead of assuming numbers are always present.
- Reports and charts show gaps ("unknown", "not measured") rather than smooth numbers.

## What was turned down
- **Defaulting missing values to `0`, `$0`, or an 8-hour workday:** rejected because zero means a measured zero (free local run, zero hours available, zero percent conversion) and hides missing evidence.
- **Estimating unrecorded hosted costs or market numbers:** rejected; missing prices and convenience samples stay explicit rather than fabricated.

## Where in the code
- `apps/api/src/atlas/core/providers.py`
- `apps/api/src/atlas/agents/lens/scoring.py`
- `apps/api/src/atlas/agents/helm/planner.py`
- `apps/api/src/atlas/agents/vector/applications.py`
- `apps/api/src/atlas/agents/vector/eligibility.py`
- `apps/api/src/atlas/agents/signal/metrics.py`
- `apps/api/src/atlas/agents/radar/rules.py`
