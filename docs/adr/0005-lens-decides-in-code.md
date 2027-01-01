# 0005: LENS decides in code, never a model

## Context
LENS compares two AI system versions on paired cases against a locked evaluation contract. During testing, a 3B local model advised shipping a candidate that the contract blocked.

## Decision
Compute paired counts, matched differences, confidence intervals, and the release verdict (`pass`, `block`, or `inconclusive`) deterministically in Python (`atlas.lens_scorer` and `atlas.agents.lens.scoring.gate`). In LENS chat, `grounded()` always states the stored gate result and discards model text that disagrees with or omits the stored decision. Keep in-process Python as the default scorer and keep the Blood CLI scorer (`experiments/blood/lens`) as an opt-in experiment (`preferences.blood_flags.lens`) with automatic fallback to Python.

## What it costs
- LENS chat cannot produce free-form ship/no-ship advice without an attached comparison, and discards model text that does not match the stored verdict.
- The Blood scorer adds an optional binary and parity test suite to maintain, even though it is off by default.

## What was turned down
- **Letting a language model decide or soften a release gate:** turned down after observing a 3B local model recommend shipping a blocked candidate.
- **Two separate Python reference scorers (app vs CLI):** turned down to prevent drift; one module (`atlas/lens_scorer.py`) serves app, CLI, and parity checks.
- **Making Blood the default scorer:** although the Blood CLI is 7.3x to 16.1x faster than the Python CLI on raw JSONL, rows in the app are already in memory, where in-process Python is 11x to 220x faster than spawning Blood (and Blood `v0.0.28` is pre-alpha).

## Where in the code
- `apps/api/src/atlas/lens_scorer.py`
- `apps/api/src/atlas/agents/lens/scoring.py`
- `apps/api/src/atlas/agents/lens/advice.py`
- `apps/api/src/atlas/core/chat.py`
- `docs/BLOOD_EXPERIMENT.md`
- `.orchestration/DECISIONS.md` (D8, D10, D11)
