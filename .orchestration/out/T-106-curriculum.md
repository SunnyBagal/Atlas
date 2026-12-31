# T-106 Independent Curriculum Review (`shapes-broadcasting`, `task-spec-denominators`)

Reviewed lessons `curriculum/lessons/shapes-broadcasting/lesson.yaml` and `curriculum/lessons/task-spec-denominators/lesson.yaml`, plus their four exercises (`fix-silent-broadcast`, `masked-mean-pool`, `outcome-report`, `write-task-spec`).

**Method:** Solved all three code exercises strictly from `prompt.md` and `starter.py` alone before opening `solution.py`, `exercise.yaml`, or test files, then ran all tests in ephemeral temp dirs using `curriculum/.venv/bin/python` (Python `3.13.5`, PyTorch `2.16.0`). Verified all inline lesson code blocks, then tested adversarial wrong solutions against visible and hidden test suites.

## What Passed Cleanly
- **Lesson factual accuracy:** Every inline code block in both `lesson.yaml` files executed cleanly in `curriculum/.venv` (PyTorch `2.16.0`, matching the version cited in `shapes-broadcasting`) and matched every `# ->` expected output comment verbatim. Prediction answers and explanations are accurate.
- **Blind-solve test compatibility:** All three independent blind solutions passed 8/8 visible + hidden tests on the first run; no valid solution was falsely rejected.
- **`write-task-spec` (written exercise):** Clear prompt, well-scoped 8-item checklist, realistic model answer (`solution_md`), and concrete 6-point grading rubric; hints are Socratic and do not give the answer away.

## Findings (P0–P3)

### P1 — High Impact (wrong solutions pass all tests)

1. **`masked-mean-pool`: Nested Python loop over `B` and `T` passes 8/8 tests despite explicit prompt ban**
   - **Location:** `curriculum/exercises/masked-mean-pool/prompt.md`, `test_hidden.py`
   - **Observed:** `prompt.md` states *"do not loop over B, T or D."* A double-loop submission (`for b in range(B): for t in range(T): ...`, mirroring `_reference` in `test_hidden.py`) passed **8/8** visible + hidden tests.
   - **Proposed fix:** Add a hidden test on a larger tensor (e.g. `(64, 128, 64)`) with a tight wall-time assertion or inspect the function AST for `For`/`While` loops over tensor dimensions so looping submissions fail reliably.

2. **`masked-mean-pool`: Biased epsilon denominator (`count + 1e-8`) and `nan_to_num * keep` both pass 8/8 tests; gradient test omits non-finite padding**
   - **Location:** `curriculum/exercises/masked-mean-pool/test_hidden.py`, `exercise.yaml` (`solution_md`)
   - **Observed:**
     - `solution_md` explicitly warns *"Adding a small epsilon to every count would slightly bias every other row"*, yet `total / (count + 1e-8)` passed **8/8** tests because `test_ignores_padding` uses `torch.allclose` (`rtol=1e-5`) and float32 rounds `1.0 / (1.0 + 1e-8)` to `1.0`.
     - `test_gradient` uses finite `1.0` in padded slots, so it never verifies that `tokens.grad` stays finite when padded positions contain `nan`/`inf` (the exact backward-pass failure mode of `tokens * keep`).
   - **Proposed fix:** Test `float64` exactness (or tight `atol=1e-12` on `float64`) to catch `+ 1e-8`, and put `float("nan")` / `float("inf")` in the padded position of `test_gradient` (plus a gradient check on an all-padded row).

### P2 — Medium Impact (contract-violating solutions pass; overly prescriptive Hint 3)

3. **`fix-silent-broadcast`: Missing hidden tests for `target` with shape `(N, 1)` and `pred` with shape `(1, N)`**
   - **Location:** `curriculum/exercises/fix-silent-broadcast/test_hidden.py`
   - **Observed:** A wrong solution that accepts `pred` of shape `(1, N)` via `reshape(-1)` and omits `target.ndim == 1` (allowing `target` of shape `(N, 1)` to broadcast into `(N, N)`) passed **8/8** tests, violating the prompt contract (`pred` is `(N, 1)` or `(N,)`, `target` is `(N,)`, raise `ValueError` otherwise).
   - **Proposed fix:** Add hidden checks in `test_two_columns_raise` / `test_mismatched_lengths_raise` for `_raises_value_error(torch.zeros(4), torch.zeros(4, 1))`, `_raises_value_error(torch.zeros(4, 1), torch.zeros(4, 1))`, and `_raises_value_error(torch.zeros(1, 4), torch.zeros(4))`.

4. **`outcome-report`: Skipping excluded cases before validation passes 8/8 tests despite explicit prompt rule**
   - **Location:** `curriculum/exercises/outcome-report/test_hidden.py`
   - **Observed:** `prompt.md` explicitly requires *"A record for an excluded case is ignored, apart from the validity checks below."* A wrong solution that executes `if case_excluded[cid]: continue` before checking duplicate IDs and invalid statuses passed **8/8** tests.
   - **Proposed fix:** In `test_bad_records_raise`, add cases where an **excluded** case has two records and where an excluded case has an invalid status (e.g. `"done"`), asserting `ValueError` for both.

5. **`masked-mean-pool` & `outcome-report`: Hint 3 borders on a step-by-step code recipe**
   - **Location:** `curriculum/exercises/masked-mean-pool/exercise.yaml`, `curriculum/exercises/outcome-report/exercise.yaml`
   - **Observed:** Both Level-3 hints walk through every line of `solution.py` in exact execution order (`masked-mean-pool` Hint 3 lists all 4 tensor operations sequentially; `outcome-report` Hint 3 lists the exact dict-indexing -> loop -> branch -> zero-check sequence).
   - **Proposed fix:** Tighten Level-3 hints to point at the remaining trap (e.g. zero-count division / iterating over cases instead of records) without narrating the entire pipeline in order.

### P3 — Minor Prompt Clarifications

6. **`fix-silent-broadcast` (`prompt.md`):** State whether `N == 0` is an assumed precondition or must raise `ValueError` (`solution.py` lets `(0,)` reach `argmax` and raise `RuntimeError`), and optionally note tie-breaking (`argmax` returns the first index).
7. **`outcome-report` (`prompt.md`):** Clarify how `{"status": "ok", "passed": None}` should behave (currently `solution.py` counts it as `valid` and not a pass, which is reasonable, but learners may wonder whether `status == "ok"` with `passed: null` should raise `ValueError`).
