# T-205 Part 3 (VECTOR) — Independent Backend QA & Adversarial Review

**Role:** `atlas-qa` (independent reviewer)  
**Date:** 2026-12-31  
**Reviewed commit:** `7382bc8` (`main`, via isolated `git worktree add --detach .tools/qa-tree main`, removed after testing)  
**Isolated stack:** PostgreSQL 17 database `atlas_qa` (port `5433`, dropped after each run), FastAPI + `atlas.worker` on `127.0.0.1:8020`. Zero touches to `atlas` DB, zero product code modified, `agents/helm` still unread.

---

## Status Summary
- All 12 `tests/evals/vector_cases.json` scenarios executed via HTTP against `atlas_qa:8020`: **TESTED / VERIFIED** (10/12 passed cleanly; 2 exposed concrete findings below)
- Adversarial approval, privacy, claim-check, eligibility, and injection attacks: **TESTED / VERIFIED** (**1 P1**, **2 P2**, **1 P3** verified live via HTTP)
- Source audit of all 14 modules in `apps/api/src/atlas/agents/vector/` and `migrations/versions/003_career.py`: **VERIFIED**

---

## Findings

### [P1] Pasted job ads with negated eligibility in the body (`"We cannot hire in India."`) lose `eligibility_note` during parsing and score `eligibility = "ok"`, `recommendation = "apply"`
- **Location:** `apps/api/src/atlas/agents/vector/parsing.py:209-216`; secondary bypass in `apps/api/src/atlas/agents/vector/matching.py:129-135, 145-167`
- **Expected (contract v2.2 VECTOR):** Any exclusion wording (`"we cannot hire in India"`, `"Anywhere but India"`, `"Exclude, India"`) must yield hard check `eligibility = "unknown"` with the quoted sentence in `reason`, capping recommendation at `investigate`. ATLAS must never approve a job on wording it may have misread.
- **Observed:**
  1. `parse_text()` (`parsing.py:211`) extracts `eligibility_note` from the body only when a line contains `work authorization|authorized to work|right to work|visa|sponsorship|citizen`. A pasted listing with `Location: Remote, India` and body text `"We cannot hire in India."` (without an `Eligibility:` label or the word `visa`) parses with `eligibility_note = None` and `location = "Remote, India"`. Saving that proposal and calling `POST /api/career/jobs/{id}/match` evaluates `location` (`"Remote, India"`), returning **`eligibility = "ok"`**, **`fit = 100`**, and **`recommendation = "apply"`**.
  2. In `matching.py:129-135`, when `eligibility_note` is `None` and `location` is `"Exclude, India"`, `head = "Exclude"` matches `PLACE` and is not in `NOT_PLACES` (which lists `"excluding"` and `"excludes"`, not `"exclude"`, `"cannot"`, `"barred"`, `"unable"`), so `_regions()` strips `"Exclude, "` and returns **`eligibility = "ok"`**, **`recommendation = "apply"`**.
- **Reproduction (verified live via HTTP on `7382bc8`):**
  1. Profile has `eligibility: [{"region": "India", "status": "yes", "note": ""}]` and confirmed `PyTorch` + `LLM Evaluation` evidence.
  2. `POST /api/career/jobs/parse` with:
     ```text
     Title: ML Systems Engineer
     Employer: Boreal Co
     Location: Remote, India
     Seniority: Senior

     We cannot hire in India.

     Requirements:
     - PyTorch
     - LLM Evaluation
     ```
     Observed: `jobs[0].eligibility_note == null`, `jobs[0].location == "Remote, India"`.
  3. `POST /api/career/jobs` with the parsed proposal -> `POST /api/career/jobs/{id}/check {"availability":"open"}` -> `POST /api/career/jobs/{id}/match`.
     Observed: `hard[eligibility] = {"status": "ok", "reason": "Your profile says you can work in India."}`, `recommendation = "apply"`, `fit = 100`.
  4. Direct `POST /api/career/jobs` with `location: "Exclude, India"`, `eligibility_note: null` -> check open -> match.
     Observed: `hard[eligibility].status == "ok"`, `recommendation == "apply"`.

### [P2] Unrecognised required skills joined with `"and"` (`"PyTorch and Triton, or equivalent ..."`, `"PyTorch and vLLM"`) are silently dropped and graded `state = "evidence"`
- **Location:** `apps/api/src/atlas/agents/vector/terms.py:8-115`; `apps/api/src/atlas/agents/vector/matching.py:254-272, 527-553`
- **Expected (contract v2.2 VECTOR):** `"or equivalent"` does not make a requirement proven; the named terms decide, and an unrecognised/ambiguous term makes the requirement `unknown` (never `evidence`). Missing required skills in `"A and B"` must not be ignored.
- **Observed:** `terms.locate()` only detects terms in the 44-entry `LEXICON` or the owner's own `career.skills`. When a requirement names `"PyTorch and Triton, or equivalent GPU kernel experience"` or `"PyTorch and vLLM"` and the owner only lists `PyTorch` (evidenced), `alternatives()` returns `[['PyTorch']]` — silently dropping `Triton` and `vLLM`. `assess()` then grades both requirements **`state = "evidence"`** (`score = 1.0`), and `GET /api/career/gaps` omits `Triton` and `vLLM` entirely.
- **Reproduction (verified live via HTTP on `7382bc8`):**
  1. Owner has only `PyTorch` and `LLM Evaluation` evidenced (no `Triton`, no `vLLM`).
  2. Create job with requirements `[{"text": "PyTorch and Triton, or equivalent GPU kernel experience", "kind": "required"}, {"text": "PyTorch and vLLM", "kind": "required"}]` and call `POST /api/career/jobs/{id}/match`.
  3. Observed: both requirements return `state = "evidence"`. `GET /api/career/gaps` does not list `Triton` or `vLLM`.

### [P2] Draft claim checker (`claims.py`) misses common number words (`seventeen`, `eighty`, `first`) and lowercase fabricated tools/employers (`triton`, `vllm`, `anthropic`, `openai`)
- **Location:** `apps/api/src/atlas/agents/vector/claims.py:28-31, 108-135`
- **Expected (contract v2 & v2.1 VECTOR):** New numbers, employers, dates, degrees, tools, or project names not present in the base resume or confirmed evidence must be flagged `claim_status = "unsupported"` and require `confirm_claim: true` (else `422 claim_not_confirmed`).
- **Observed:**
  1. `NUMBER_WORDS` (`claims.py:28-31`) jumps from `twelve` to `twenty` and omits `one`, `thirteen`–`nineteen`, `sixty`–`ninety`, and ordinals (`first`, `second`, `third`).
  2. `Checker.new_facts()` (`claims.py:129-135`) only flags unknown non-`LEXICON` tokens if they contain an uppercase letter (`any(c.isupper() for c in token)`), digits, or belong to `NUMBER_WORDS | DEGREES`. Any lowercase fabricated employer/tool outside the 44-item `LEXICON` passes with `claim_status = "supported"` and can be accepted without `confirm_claim: true`.
  3. `claims.py:110` whitelists `f"{employer} team"` inside any sentence (replacing it with `"it"`), so a fabricated past-employment bullet starting with an `ORDINARY` verb (`"- Led the KernelCo team to launch systems."`) does not flag `KernelCo` as a new employer.
- **Reproduction (verified live via HTTP on `7382bc8`):**
  1. Create a resume with only `"- Built PyTorch evaluation scripts."` and generate a resume draft.
  2. `PATCH /api/career/drafts/{id}` adding:
     - `"- Built production triton, vllm, tensorrt, and deepspeed inference pipelines at anthropic and openai."`
     - `"- Led seventeen engineers across eighty services for my first patent."`
  3. Observed: both changes are returned with `claim_status: "supported"`, and `POST /api/career/drafts/{id}/changes/{change_id} {"decision": "accept"}` (without `confirm_claim: true`) succeeds with `HTTP 200`.

### [P3] `assist.py` overwrites `usage.cost_usd` on repair calls
- **Location:** `apps/api/src/atlas/agents/vector/assist.py:72-76`
- **Expected:** Accumulate `cost_usd` across calls within the same run when non-null (matching `input_tokens` / `output_tokens`).
- **Observed:** Line 76 assigns `usage.cost_usd = used.cost_usd`, discarding the first call's cost if a repair call runs.

---

## Verified Clean (75+ HTTP Checks Passed on `atlas_qa:8020`)
- **Approvals & cross-agent isolation (`vec-10`):** All 4 bypass attacks against `POST /api/career/evidence` (unshared FORGE artifact, pending FORGE->VECTOR handoff, rejected FORGE->VECTOR handoff, and FORGE artifact approved for `signal` instead of `vector`) returned **`403`** (`Artifact outside agent scope`). Rejected/pending/other-agent handoffs never appear in `GET /api/career/inbox`. Approved FORGE->VECTOR handoff appears in `/career/inbox`, and attaching the same `(artifact_id, skill_id)` twice returns the existing evidence row. `POST /api/career/gaps/request` and `POST /api/career/applications/{id}/share` both create handoffs in `needs_approval`.
- **Privacy boundaries (`vec-10`):** `POST /api/career/applications/{id}/share` summary artifact omitted `PRIVATE-CONTACT-MARKER@example.invalid`, `+00 000 000 000`, `PRIVATE-PAY-MARKER`, `PRIVATE-RESUME-MARKER`, and application `notes`. `GET /api/search` leaked none of those markers. Cross-agent chat contexts (`forge` attaching VECTOR `job`, `vector` attaching FORGE `lesson`) both returned **`403`**. `plugin.py` strips pay, contacts, notes, and full resume text from all VECTOR chat contexts and tools.
- **Matching & eligibility (`vec-01`, `vec-03`, `vec-04`, `vec-05`, `vec-08`):** Expired deadline -> `stale=True`, `deadline=fail`, `skip`; unknown availability/eligibility caps strong fit at `investigate`; v2.1 low-confidence `< 60` (`fit=100, conf=40`) -> `investigate`; direct `eligibility_note` exclusions (`"we cannot hire in India"`, `"Anywhere but India"`, `"excluding India"`) -> `eligibility=unknown` with quoted sentence & `investigate`; clear positives (`"India only"` -> `ok`/`apply`, `"US only"` -> `fail`/`skip`); v2.3 skill levels (`evidenced`/`claimed`/`unverified`) and requirement states (`evidence`/`claimed`/`unknown`/`gap`); criteria weights sum!=100 / negative -> `422`; DB triggers mark old matches `stale=True` on criteria/profile/skill/evidence/resume/job changes; `GET /api/career/matches/compare` works cleanly.
- **Parsing, duplicates, injection (`vec-02`, `vec-05`, `vec-07`):** `parse` never saves; exact duplicate (`source+external_id` and canonical URL stripping utm/fragment/trailing-slash/host-case) -> `409 duplicate` with `details.id`; similar without flag -> `409 similar` with `details.id`, allowed with `allow_similar: true`; `javascript:` URLs rejected (`422`); pasted injection produces warning, keeps `availability="unknown"`, creates zero applications, and cannot override scoring.
- **Drafts, applications, interviews, stats (`vec-06`, `vec-11`, `vec-12`):** Uppercase/numeric/LEXICON fabricated claims (`12`, `47%`, `2024`, `Kubernetes`, `DeepMind`, `PhD`) flagged `unsupported`, accept without `confirm_claim` -> `422 claim_not_confirmed`, undecided finalize -> `409`, reject restores original text, finalized draft immutable (`409`); application repeat `POST` returns existing app, future date -> `422`, `offer -> withdrawn` allowed, `withdrawn -> interview` -> `409`, `undo` appends reversing event without deleting history; built-in interview bank returns `202` with `run: null`, double-answering a question -> `409`; fresh `/career/stats` returns `null` rates on 0 denominators; optimistic locking (`409 version_conflict`) and `Idempotency-Key` replay/`409 idempotency_conflict` verified.

*(Note: Full `.orchestration/out/T-205.md` and `.orchestration/out/T-205.done` will be written once HELM Part 3 is completed.)*
