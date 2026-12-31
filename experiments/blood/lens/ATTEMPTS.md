# Blood LENS Scorer — Coding-Agent Attempt Log

Compiler: `blood 0.0.28 (#43475fb3, store vintage #b6a0044a)` on macOS 27.3 (Apple M1 Pro, arm64).
Store: `--db /Users/sunny/atlas/.tools/blood-db` (note: `BLOOD_CACHE_DIR=/Users/sunny/atlas/.tools/blood-cache` was rejected by Blood because `BLOOD_CACHE_DIR` must live outside the git checkout `/Users/sunny/atlas`, whereas `--db` inside `.tools/` is accepted).

## Attempt 1 — Initial implementation (`main.blood`)
- **Strategy:** Consulted `skills/blood/SKILL.md`, `references/language.md`, `examples/io.blood`, and `share/skill/std.sig` before writing code. Implemented `score_bytes` and `run_cli` using `std.bytes.validate_utf8`, `std.json.Pull.with_surrogates(..., .Reject)`, `std.Map<str, u8>`, `std.Set<str>`, `std.bytes.Bytes`, `std.json.push_str`, and `std.text.push_f64_shortest`.
- **Result:** `blood check` failed (`rc=1`, 3 definitions refused) on `str.as_bytes()`:
  - `rejected dot_call: no method .as_bytes on str` in `lens.bytes_eq`, `lens.golden five-row fixture`, `lens.empty input`.
  - Compiler hint: use `s.byte(i)` / `s.len()` on `str`, or `std.bytes.of_str(s).view_of()` for `[u8]`.

## Attempt 2 — Fix `str` byte access
- **Repair:** Replaced `b.as_bytes()` in `bytes_eq` with `b.len()` + `b.byte(i)` (zero-allocation byte comparison) and replaced `.as_bytes()` in tests with `std.bytes.of_str(...).view_of()`.
- **Result:** Passed completely:
  - `blood check`: `ok: check`
  - `blood test`: `ok listed=0 picked=3 executed=3 passed=3 failed=0 skipped=0 refused=0`
  - `blood lint`: `ok: 0 lint findings`
  - `blood build lens.main -o build/lens`: `ok: built lens.main -> build/lens`
  - Smoke test against `Atlas_build/fixtures/paired.jsonl` matched `Atlas_build/fixtures/expected.json` byte-for-byte.

## Parity Verification (`parity_test.py`, seed `20261231`)
- **Cases executed:** 2,572 total (62 deterministic adversarial cases, 10 random shuffles of 400 rows, 2,000 valid seeded random JSONL files, 500 invalid seeded random JSONL files) comparing Python 3.13.5 (`apps/api/src/atlas/lens_scorer.py`) vs Blood `v0.0.28` (`experiments/blood/lens/build/lens`).
- **Core parity mismatches (exit code, stdout JSON equivalence, exact float equality, empty stdout on failure):** **0 / 2,572 (100% parity)**.
- **Documented stderr error-code differences (2 / 2,572, both still exit code 2 with empty stdout):**
  1. `id_lone_surrogate` (`{"id":"\ud800",...}`): Python `json.loads` accepts lone surrogates and fails during UTF-8 stdout encoding (`{"error":"invalid_id","line":null}`); Blood `std.json.Pull.with_surrogates(..., .Reject)` enforces RFC 8259 at parse time (`{"error":"invalid_json","line":1}`).
  2. `invalid_nan_expected` (`{"id":"x","expected":NaN,...}`): Python `json.loads` accepts non-standard `NaN` (`{"error":"invalid_expected","line":1}`); Blood enforces RFC 8259 (`{"error":"invalid_json","line":1}`).
- **Other 2,570 cases:** Exact match including `error` code and `line` number on stderr (covers duplicate keys, escaped duplicate keys `\u0069d`, nested duplicate keys, floats `1.0`/`0.0`/`1e0`, `-0`, 36-digit integers, Unicode/emoji/U+2028/escaped IDs, CRLF, blank lines, form-feed lines, and invalid UTF-8).
