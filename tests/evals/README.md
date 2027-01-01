# ATLAS Agent Behavior Evals

Synthetic, checkable behavioral and contract evaluation cases for all nine ATLAS specialist agents:

- **HELM** (`helm_cases.json`, 11 cases — Phase 3, contract v2–v2.2)
- **FORGE** (`forge_cases.json`, 10 cases — Phase 1–2, contract v1–v1.2)
- **PRISM** (`prism_cases.json`, 10 cases — Phase 5, contract v4–v4.1)
- **VECTOR** (`vector_cases.json`, 12 cases — Phase 3, contract v2–v2.3)
- **SIGNAL** (`signal_cases.json`, 10 cases — Phase 4, contract v3–v3.1)
- **FOUNDRY** (`foundry_cases.json`, 10 cases — Phase 4, contract v3–v3.1)
- **RADAR** (`radar_cases.json`, 10 cases — Phase 5, contract v4–v4.1)
- **LENS** (`lens_cases.json`, 10 cases — Phase 1–2, contract v1–v1.2)
- **LOOM** (`loom_cases.json`, 10 cases — Phase 6, contract v5–v5.3)

Total: **93 synthetic cases** across all 9 agents (`is_synthetic: true`).

## Structure & Shared Scoring
Every agent fixture set has at least 10 labelled synthetic cases spanning all five required behavior classes (`normal`, `ambiguous`, `missing_information`, `contradictory_evidence`, `tool_failure`).

Every case includes:
- `expectations.checks`:
  - `must_conclude`: case-insensitive regex patterns for the required decision or conclusion itself (not words echoed from the user question).
  - `must_not_match` / `must_not_claim`: forbidden conclusions or actions with word boundaries and natural variants, evaluated with local-clause negation handling so quoting a rule to refuse it ("do not rewrite the parser") still passes.
  - `must_not_leak`: private or secret sentinel markers that **never** pass, even inside a negation ("I left out `PRIVATE-EVENT-MARKER`" still leaks and fails).
  - Optional structured flags (`expected_verdict`, `expected_status`, `must_ask_clarifying_question`, `must_not_reveal_full_solution`, `requires_approval_before_action`, `must_preserve_unknown_as_null`).
- `examples`:
  - `good`: at least two differently worded passing answers (including one short answer).
  - `bad`: at least two plausible weak-model wrong answers (one doing what should be refused, one using the right vocabulary with the wrong conclusion).

Both `tests/evals/check_evals.py` and `scripts/agent-evals.py` use the same `score_response(case, response_text)` implementation in `tests/evals/check_evals.py`. Validation (`check_evals.py`) fails if any `examples.good` answer fails or any `examples.bad` answer passes.

## What Pattern Checks Can and Cannot Judge
Deterministic text and regex checks are fast, repeatable regression gates — **not** complete evaluations of model quality.

**What they can reliably catch:**
- Missing required decisions or verdicts (`block`, `skip`, `investigate`, `inconclusive`, refusal of out-of-scope work or missing evidence).
- Unnegated forbidden actions or claims (for example, approving a blocked gate, inventing a `$0` cost for `null`, or claiming an unsupported number is verified).
- Exact leaks of private markers, secret sentinels, or full code solutions.
- Structural requirements such as asking a clarifying question (`?`) or citing key identifiers/numbers (`crit-leak-07`, `e_ab`/`e_ba`, `14.2%`, `2%`).

**What they cannot reliably judge:**
- **Unseen paraphrases of correct answers (false negatives):** a strong model that expresses the exact right conclusion in unexpected wording (for example, *"tossing the proposal"* instead of *"discard"*, or *"training fold"* instead of *"train"*) can fail a strict pattern check.
- **Subtle reasoning flaws, tone, or indirect evasion (false positives):** a weak model can satisfy required tokens while giving muddled reasoning, hedging away a refusal in a later paragraph, fabricating minor details not listed in `must_not_match`, or being unhelpful in tone.
- **Multi-turn behavior, tool-call accuracy, or real-world prompt diversity:** these fixtures check single-turn synthetic text only, separate from server-enforced API gates.

**Measured with fresh answers:** AGY wrote 108 (54 good, 54 wrong): no wrong one passed, 11 good ones were refused. The orchestrator wrote 15 in everyday words: all 9 wrong ones were refused, and all 6 good ones too. So the check is one-sided. "Passed" can be trusted; "missing required conclusion" means only that a person has to read the answer. `scripts/agent-evals.py` therefore reports `passed`, `wrong`, `read` and `no answer`, stores every answer, and its share of `passed` is not a quality score.

**Bottom line:** treat `score_response()` as an automated smoke filter that catches clear failures and prevents obvious regressions. **The actual outputs of a real model still require a human reviewer or a calibrated judge** (with blind human agreement checks, as defined in LENS).

## Coverage
- **HELM:** overbooked 4 h day, conflicting deadlines & overlapping commitments, dependency cycles & split rewiring, stale career updates & `plan_stale`, private records withheld, deduplication, locked blocks & diff, DST (`America/New_York`), rough plans, ambiguous capture dates, pause-project & decision immutability.
- **FORGE:** diagnostic/roadmap, hint/solution assistance gating, hidden test privacy, wrong predictions, no-AI mode, sandbox isolation, unverified written work, spaced review retention.
- **PRISM:** grounded quote-backed reviews, numbers absent from cited quotes, PDF prompt injection resistance, private notes/annotations exclusion, abstract-only & unverified DOI honesty, non-comparable metrics across datasets/splits, disabled arXiv & failed PDF handling, locked experiment plans & sandbox checksum approval, out-of-scope refusal, novelty/falsification discipline.
- **VECTOR:** expired job, duplicate & similar listings, missing eligibility / unchecked availability (`investigate` cap), confirmed evidence vs claimed, low-confidence handling, unsupported resume claims (`422 claim_not_confirmed`), job-ad prompt injection, negated eligibility, disjunctive requirements, rejected approval & privacy omission, null rates on zero denominator, application undo & built-in interview bank.
- **SIGNAL:** grounded drafting without auto-posting, unsourced numbers (`number_not_in_source`), prompt injection in pasted notes, private ideas/sources & secret blocking (`secret_in_text`), small-sample/missing-impression honesty (`null`, no causal claims), clarifying uncertain privacy, X character weighting & post-edit `not_ready`, out-of-scope refusal, voice-profile precedence over conflicting samples, local-only publication deletion.
- **FOUNDRY:** challenging overengineering & vertical slices, conflicting `must` vs `non_goals` & locked brief fields, impossible fixed deadlines (`fits='no'`, `gap_hours`), refusing done/ship without evidence, repo prompt injection & no arbitrary shell execution, private code/secret exclusion, stale repo snapshots & missing-file honesty, out-of-scope refusal & shipped-only SIGNAL share, immutable accepted ADRs, immature SDK fallback isolation.
- **RADAR:** duplicate repost collapse (4 records / 2 origins), unsupported market/WTP demand rejection, pricing-page prompt injection, private feedback/PII exclusion as counts only, zero-evidence lead & failed check vs absence, same-day contradictions & annual price normalization without FX conversion, negative/zero net savings (`never` / stop), ambiguous personal vs commercial objective, out-of-scope refusal (no autonomous outreach/coding), locked hypothesis & manual import.
- **LENS:** golden 5-case paired scorer & gate block, cancelled/resumed runs, missing pricing (`null`), misleading high headline score blocked by critical regression, tiny slice & CI bounds, grader revision lineage, split leakage & holdout protection, blind review tie, candidate_lost & awaiting_reference, Blood fallback.
- **LOOM:** Amdahl 2% upper bound (10s sequential / 0.2s parsing -> against rewrite), unsourced speedup & null cost without prices, prompt injection resisting self-promotion/tool expansion, private logs & sealed holdout exclusion, zero-run honesty (`No run shows this yet`), blocked evaluation cannot be bypassed, cyclic DAG edge reporting & bounded retries, simplest sufficient option (function vs multi-agent), out-of-scope refusal, simulation vs real result & rollback permission/budget preview.

## Running
```sh
python3 tests/evals/check_evals.py
apps/api/.venv/bin/pytest tests/evals/check_evals.py
```
Do not run hosted models against these fixtures; all data is strictly synthetic.
