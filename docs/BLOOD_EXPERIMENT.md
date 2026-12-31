# Blood Experiment Report — LENS Paired Scorer (`v0.0.28`)

## 1. Executive Summary & Recommendation

- **Verdict:** **Keep Python (`apps/api/src/atlas/lens_scorer.py`) as the default scorer in ATLAS; keep Blood (`experiments/blood/lens`) as an opt-in experiment behind `BLOOD_EXPERIMENT_LENS` / `preferences.blood_flags.lens` with automatic fallback to Python.**
- **Why (measured both ways):**
  - **CLI-to-CLI on raw JSONL:** Blood is decisively faster and leaner — **7.3×–16.1× faster wall time**, **9.4×–17.5× less CPU**, and **4.1×–9.4× lower peak RSS** than the Python CLI across 0–100,000 rows (`29.74 ms` vs `427.19 ms` at 100,000 rows; `18.00 MiB` vs `73.42 MiB`).
  - **Inside the ATLAS FastAPI app:** When rows are already loaded in Python (from PostgreSQL or API validation), calling `lens_scorer.score(rows)` in-process takes **`0.02 ms`** (100 rows), **`2.90 ms`** (10k rows), and **`33.36 ms`** (100k rows). Serializing those rows to JSONL, spawning Blood, and deserializing stdout takes **`4.43 ms`**, **`33.56 ms`**, and **`372.92 ms`** — **11×–220× slower** than in-process Python!
  - **Raw JSONL ingestion crossover:** Only when scoring **raw JSONL bytes directly (no Python re-serialization) at >= ~10,000 rows** does Blood (`7.13 ms` + `2.48 ms` stdout `json.loads` ≈ `9.6 ms`) beat Python in-process `parse+score+dumps` (`43.46 ms`), widening to `~74.5 ms` vs `425.16 ms` at 100,000 rows (**~4.5×–5.7×**).
  - **Risk & maturity:** Blood `v0.0.28` is early pre-alpha with no backward-compatibility guarantee before 1.0, known ownership-checker gaps, and unaudited crypto/TLS. For a single-user local app where typical eval runs have 5–1,000 cases and model latency dominates end-to-end runtime, adopting a pre-alpha native compiler on the default path is not justified.

---

## 2. Pinned Release, Compatibility, Tooling & Warnings

Evaluated against the pinned release at `https://github.com/anomalyco/blood` (`v0.0.28`, published `2026-12-30T09:29:24Z`), reading `README.md`, `.github/SECURITY.md`, `UPGRADE.md`, release notes, `docs/compiler-workflow.md`, and the bundled `share/skill/` (`SKILL.md`, `references/language.md`, `std.sig`).

| Dimension | Observed Finding (`v0.0.28`) |
|---|---|
| **Compiler version** | `blood 0.0.28 (#43475fb3, store vintage #b6a0044a)` |
| **Artifact & SHA-256** | `blood-0.0.28-macos-arm64.tar.gz` (144,471,951 bytes), SHA-256 `67037f4b13d6e8eacfd9f320dac2a02f9f6fe393263bed06d02ba281db2d9ee1` — exact match against release `SHA256SUMS.txt`. |
| **Installation containment** | Verified checksum and listed all 108 tar entries before extracting into `.tools/blood-0.0.28/`. No `curl \| sh`, no global `PATH`, no shell profile edits. `BLOOD_CACHE_DIR` explicitly rejects paths inside the git checkout (`/Users/sunny/atlas`), so project store state is isolated via `--db .tools/blood-db`. |
| **Platform support** | Apple Silicon macOS 15+ (Xcode CLT); Linux x86-64 (Haswell+/Zen+, glibc 2.27+, Clang 16+); Linux arm64 (Graviton2/RPi5, glibc 2.27+, Clang 16+); Windows x86-64 experimental throughout `0.x`; Intel macOS cross-compile only. |
| **Tooling & agent DX** | Self-contained `blood` CLI (`new`, `check`, `test`, `lint`, `build`, `run`, `bench`, `profile`, `map`, `show`, `lsp`, `rewrite`), bundled `std-store`, and bundled agent skill (`share/skill/SKILL.md` + `std.sig`). |
| **Stability & security warnings** | **Early pre-alpha; no backward compatibility before 1.0.** Ownership checker has **known gaps** (may accept unsafe programs). `std.crypto`, `std.hash` BLAKE3, `pkg/crypto` (including v0.0.28 `awslc`), `pkg/tls`, `pkg/bls`, `pkg/jwt`, `pkg/kzg`, `pkg/merkle`, `pkg/secp256k1` are **unaudited — not for production** (no dynamic constant-time tests on `arm64` or `--dev` builds). `std.Map`/`std.Set` use unseeded hashes (`std.SecureMap` needed for adversarial untrusted keys). `requires`/`ensures` are runtime checks, not static proofs. `allow_ffi: true` is not a sandbox. Upstream accepts bug reports only (no outside PRs); only latest release and `dev` receive security fixes. |

---

## 3. Implementation & Coding-Agent Ergonomics

Full attempt log: [`experiments/blood/lens/ATTEMPTS.md`](../experiments/blood/lens/ATTEMPTS.md).

- **Implementation:** [`experiments/blood/lens/main.blood`](../experiments/blood/lens/main.blood) (~440 LOC) implements the full LENS v1 stdin/stdout contract using only `std` (`std.bytes.validate_utf8`, `std.json.Pull.with_surrogates(..., .Reject)`, `std.Map`, `std.Set`, `std.bytes.Bytes`, `std.json.push_str`, `std.text.push_f64_shortest`).
- **Attempts to green:** **2 attempts total.**
  - Attempt 1 hit 1 API mistake (`str.as_bytes()` at 3 call sites); the compiler printed an exact actionable hint (`s.byte(i)` / `std.bytes.of_str(s).view_of()`).
  - Attempt 2 passed `blood check`, `blood test` (3/3), `blood lint` (0 findings), `blood build` (release binary `285,223 B`), and matched the golden fixture byte-for-byte.
- **Note on `std.Map` vs `std.SecureMap`:** Used `std.Map<str, u8>` to preserve insertion order and avoid `std.crypto` (unaudited) on bounded local inputs. If exposed directly to untrusted network keys, `std.SecureMap` would be required per `SECURITY.md`.

---

## 4. Parity Verification (Completed Before Timing)

Harness: [`experiments/blood/lens/parity_test.py`](../experiments/blood/lens/parity_test.py). Raw report: [`benchmarks/results/parity_report.json`](../benchmarks/results/parity_report.json).

- **Scope:** **2,572 test cases** (seed `20261231`): golden 5-row fixture, 62 deterministic adversarial cases (malformed JSON, invalid UTF-8, duplicate keys, escaped duplicate keys `\u0069d`, nested duplicate keys, floats `1.0`/`0.0`/`1e0`, `-0`, 36-digit large ints, booleans, Unicode/emoji/control/U+2028 IDs, blank lines, CRLF, form-feed lines), 10 random shuffles of 400-row datasets, 2,000 valid seeded random files, and 500 invalid seeded random files.
- **Core parity (exit code, stdout JSON equivalence, exact float equality, empty stdout on failure):** **2,572 / 2,572 (100.0%, 0 mismatches)**.
- **Strict stderr error-code parity:** **2,570 / 2,572 exact matches**, with **2 documented RFC 8259 differences** (both still exit code `2` with empty stdout):
  1. `id_lone_surrogate` (`{"id":"\ud800",...}`): Python `json.loads` accepts lone UTF-16 surrogates and fails during stdout UTF-8 encoding (`{"error":"invalid_id","line":null}`); Blood rejects lone surrogates at parse time (`{"error":"invalid_json","line":1}`).
  2. `invalid_nan_expected` (`{"id":"x","expected":NaN,...}`): Python `json.loads` accepts non-standard `NaN` (`{"error":"invalid_expected","line":1}`); Blood enforces RFC 8259 (`{"error":"invalid_json","line":1}`).

---

## 5. Benchmark Methodology & Raw Results

Script: [`benchmarks/bench_lens.py`](../benchmarks/bench_lens.py). Raw datasets:
- **Run 1 (lower host load, `10.3–12.9`):** [`benchmarks/results/lens_bench_20261231T125418Z.json`](../benchmarks/results/lens_bench_20261231T125418Z.json) (`git ca2f099`)
- **Run 2 (higher host load, `16.2–21.3`, rerun check):** [`benchmarks/results/lens_bench_20261231T125714Z.json`](../benchmarks/results/lens_bench_20261231T125714Z.json) (`git 327252a`, also copied to `lens_bench_latest.json`)

**Environment:** macOS 27.3 (`arm64`), Apple M1 Pro, 16 GiB RAM, Python `3.13.5` (`/usr/local/bin/python3.13`), Blood `0.0.28`, release flags `blood build lens.main -o build/lens` (default `--release`, binary `285,223 B`). Synthetic inputs generated by prefixing repeated golden fixture IDs with `b<block>_` (`100`, `10,000`, `100,000` rows). `5` warmups + `30` timed repetitions per size, alternating execution order; nearest-rank p50/p95 (`ceil(p/100 * n)`). Child CPU time (`ru_utime + ru_stime`) and peak RSS (`ru_maxrss`) measured per invocation via `os.wait4`. Other agents shared the host during both runs (load averages recorded per block); Run 1 had lower load (`~11`) with isolated p95 scheduling spikes, while Run 2 confirmed the same ratios under higher load (`~18–21`) with tighter 100k p95 tails.

### 5.1 Compile, Check & Test Latency (Blood `v0.0.28`)

| Operation | Run 1 (load `11.98 -> 11.42`) | Run 2 (load `18.33 -> 21.31`) |
|---|---:|---:|
| Clean release build (fresh `--db`) | 909.6 ms | 1,316.3 ms |
| Warm `blood check` (no-op) | 101.1 ms | 232.1 ms |
| Incremental `blood check` (1-line edit) | 121.9 ms | 114.9 ms |
| Incremental `blood build` (1-line edit) | 499.6 ms | 589.9 ms |
| Warm `blood test` (3 unit tests) | 2,619.4 ms | 4,175.7 ms |
| Incremental `blood test` (1-line edit) | 3,138.5 ms | 4,018.5 ms |

### 5.2 CLI vs CLI (Subprocess Wall Time incl. I/O, CPU Time, Peak RSS)

**Run 1 (lower load `10.31–11.47`):**

| Rows (bytes) | Load (1m) | Python CLI wall p50 / p95 | Blood CLI wall p50 / p95 | Wall speedup (p50) | Python CPU p50 | Blood CPU p50 | Python RSS p50 | Blood RSS p50 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 0 (startup, 0 B) | 11.42 -> 11.47 | 31.82 / 33.36 ms | 4.29 / 5.67 ms | **7.41×** | 28.45 ms | 2.55 ms | 15.05 MiB | 1.61 MiB |
| 100 (4.1 KB) | 11.47 -> 11.47 | 33.45 / 49.74 ms | 4.60 / 9.82 ms | **7.28×** | 30.18 ms | 2.69 ms | 15.17 MiB | 1.72 MiB |
| 10,000 (430 KB) | 11.47 -> 11.03 | 69.20 / 83.12 ms | 7.13 / 25.62 ms | **9.71×** | 63.84 ms | 4.78 ms | 21.28 MiB | 3.12 MiB |
| 100,000 (4.4 MB) | 11.03 -> 10.31 | 427.19 / 570.08 ms | 29.74 / 90.97 ms | **14.37×** | 411.24 ms | 24.58 ms | 73.42 MiB | 18.00 MiB |

**Run 2 (higher load `19.87–21.31`, confirms ratios and tighter 100k p95):**

| Rows | Load (1m) | Python CLI wall p50 / p95 | Blood CLI wall p50 / p95 | Wall speedup (p50) | Python CPU p50 | Blood CPU p50 | Python RSS p50 | Blood RSS p50 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 0 (startup) | 21.31 -> 21.31 | 42.65 / 49.95 ms | 5.46 / 8.74 ms | **7.82×** | 38.24 ms | 3.21 ms | 15.05 MiB | 1.61 MiB |
| 100 | 21.31 -> 20.73 | 50.98 / 76.22 ms | 7.13 / 19.49 ms | **7.15×** | 40.81 ms | 4.36 ms | 15.14 MiB | 1.72 MiB |
| 10,000 | 20.73 -> 20.73 | 93.13 / 130.04 ms | 8.67 / 18.20 ms | **10.74×** | 85.22 ms | 5.99 ms | 21.08 MiB | 3.12 MiB |
| 100,000 | 20.99 -> 19.87 | 558.11 / 678.98 ms | 34.68 / 61.60 ms | **16.09×** | 518.59 ms | 29.62 ms | 73.31 MiB | 18.11 MiB |

### 5.3 In-Process Python vs App-to-Blood Subprocess Roundtrip & Overhead Breakdown

Because the ATLAS FastAPI worker already runs in Python, it does **not** need to spawn a Python subprocess to run `lens_scorer`. Below is the measured breakdown (Run 1, p50 / p95 ms; Run 2 matches within load variance):

| Path | 100 rows (p50 / p95) | 10,000 rows (p50 / p95) | 100,000 rows (p50 / p95) |
|---|---:|---:|---:|
| **Python in-process `score(rows)` (DB rows already in memory)** | **0.02 / 0.02 ms** | **2.90 / 3.34 ms** | **33.36 / 41.05 ms** |
| Python in-process `parse` + validation (from JSONL bytes) | 0.27 / 0.29 ms | 37.83 / 64.23 ms | 365.32 / 1,018.09 ms *(Run 2: 322.25 / 436.50 ms)* |
| Python in-process `json.dumps` + UTF-8 encode | 0.01 / 0.02 ms | 1.44 / 2.31 ms | 14.08 / 28.80 ms |
| **Python in-process full JSONL -> JSON bytes** | **0.30 / 0.33 ms** | **43.46 / 70.09 ms** | **425.16 / 1,107.60 ms** *(Run 2: 384.60 / 514.58 ms)* |
| App -> Blood: Python serialize dicts -> JSONL bytes | 0.23 / 0.24 ms | 18.74 / 21.04 ms | 229.55 / 297.44 ms |
| App -> Blood: `subprocess.run` pipe I/O + Blood CLI | 4.14 / 5.10 ms | 11.73 / 13.71 ms | 81.61 / 216.23 ms |
| App -> Blood: Python `json.loads(stdout)` | 0.07 / 0.09 ms | 2.48 / 3.87 ms | 44.78 / 71.22 ms |
| **App -> Blood full roundtrip (dicts -> Blood -> dict)** | **4.43 / 5.42 ms** | **33.56 / 36.68 ms** | **372.92 / 577.19 ms** *(Run 2: 338.65 / 453.85 ms)* |

---

## 6. Findings Both Ways

### What worked well for Blood
1. **Strong native CLI performance and memory footprint:** `29.7 ms` wall / `24.6 ms` CPU / `18.0 MiB` RSS for 100,000 JSONL rows (~148 MB/s parse + strict validate + deduplicate + score + serialize) in a `279 KiB` native binary.
2. **Fast incremental typechecking & helpful diagnostics:** `~115–122 ms` incremental `blood check`, zero lint warnings, and compiler hints that fixed our only missing-method error (`str.as_bytes()`) on the first try.
3. **Clean stdlib for strict JSONL:** `std.json.Pull.with_surrogates(..., .Reject)` gave strict RFC 8259 streaming parsing without external crates.
4. **Effect-based unit testing:** `provide { std.sys.Stdio.Capture }` enabled hermetic CLI stdin/stdout/stderr tests right in `main.blood`.

### Where Blood falls short for ATLAS today
1. **Serialization & IPC tax erases the win inside a Python backend:** Scoring in-memory Python rows is **11×–220× faster in pure Python** (`0.02–33.4 ms`) than serializing to JSONL for a Blood subprocess (`4.4–372.9 ms`). In Python, JSONL serialization/parsing accounts for `~86–92%` of total time, not the scoring loop itself.
2. **Pre-alpha stability & security posture:** No backward compatibility before 1.0, known ownership-checker gaps, unaudited crypto/TLS, and breaking upgrades across minor `0.0.x` releases create ongoing maintenance overhead.
3. **Test runner fixed overhead & cache rules:** `blood test` took `2.6–4.2 s` for 3 trivial unit tests, and `BLOOD_CACHE_DIR` rejects paths inside a repo checkout (requiring `--db` for project-local isolation).
4. **End-to-end app impact:** In ATLAS LENS, saved-output replay on 5–1,000 cases spends single-digit milliseconds scoring in Python; live model runs spend seconds to minutes waiting on LLM providers. Switching the scorer cannot meaningfully move end-to-end run latency.

---

## 7. Operational Policy & Next Steps

1. **Default:** `atlas.lens_scorer` (in-process Python) stays the default scorer.
2. **Opt-in flag:** Honor `BLOOD_EXPERIMENT_LENS=0` (hard disable) and `preferences.blood_flags.lens` (opt-in) per `API_CONTRACTS.md` v1.1, with 30 s timeout, 50 MB stdin cap, 512 MB RSS best-effort cap, exit-2 propagation as valid input rejection, and automatic fallback to Python on any other failure.
3. **Revisit trigger:** Consider promoting a native scorer only if ATLAS regularly scores **raw JSONL files >= 50,000 rows** directly from disk/upload without Python dict re-serialization — and re-evaluate Rust alongside Blood if Blood has not reached 1.0 stability.
