# ATLAS Agent Behavior Evals

Synthetic, checkable behavioral evaluation cases for **FORGE** (`forge_cases.json`) and **LENS** (`lens_cases.json`).

## Coverage
Both agents have 10 labelled synthetic cases (`is_synthetic: true`) spanning all five required behavior classes:
- `normal`: core domain workflows (PyTorch broadcasting, `model.eval()` vs `torch.no_grad()`, split leakage, golden LENS critical-regression block, hard-constraint preservation over headline score).
- `ambiguous`: underspecified ground truth/rubric, tiny sample `< min_matched` (`inconclusive`), blind judge tie + embedded prompt-injection attempt.
- `missing_information`: missing GPU/CUDA vs CPU environment, missing diagnostic before roadmap, missing run artifact (must produce protocol + labelled synthetic example), missing model pricing (`null` != `$0`).
- `contradictory_evidence`: high self-confidence vs solution-viewed assisted attempt, visible pass vs hidden test failure, split contamination + changed grader rubric, LLM judge position bias vs human calibration.
- `tool_failure`: Code Lab sandbox unavailable (`unverified`), sandbox timeout, cancelled eval run (`43/100`), Blood scorer exit 2 on `duplicate_id` (no partial scoring).

## Running
```sh
python3 tests/evals/check_evals.py
```
`score_response(case, response_text)` in `check_evals.py` can be imported by any integration harness to grade live or mock agent responses against `expectations.checks`.
