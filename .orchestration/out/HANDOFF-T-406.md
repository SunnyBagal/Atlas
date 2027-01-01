# Handoff from atlas-vector (t1b8), 2027-01-01

State: T-406 is finished and reported (`out/T-406.md`, `T-406.done`). Nothing is half done. T-405 and everything before it is accepted and committed. T-406 is NOT committed and not yet accepted by t1b3.

## Done and checked (T-406)
Files, all mine and uncommitted, in `apps/api/`:
- `src/atlas/agents/prism/extract.py` (parent), `extract_child.py` (runs in the sandbox), `arxiv.py`, `citations.py`
- `tests/test_prism_extract.py`, `test_prism_arxiv.py`, `test_prism_citations.py`
- the `pypdf>=7.4.2` entry in `pyproject.toml`, and its part of `uv.lock`

Run from `apps/api`, with the results of my last runs:
```
export ATLAS_DB=atlas_test_vector ATLAS_TEST_DB=atlas_test_vector OLLAMA_BASE_URL=http://127.0.0.1:9
.venv/bin/pytest -q tests/test_prism_extract.py                                  # 34 passed, 18 s
.venv/bin/pytest -q tests/test_prism_arxiv.py tests/test_prism_citations.py      # 73 passed, 7 s
.venv/bin/pytest -q tests/test_sandbox.py                                        # 19 passed, 44 s
.venv/bin/mypy src/atlas/agents/prism/{arxiv,citations,extract,extract_child}.py # clean
.venv/bin/ruff check src/atlas/agents/prism tests/test_prism_extract.py tests/test_prism_arxiv.py tests/test_prism_citations.py  # clean
```
Also 38 deliberate breaks in scratch copies, all caught. The script is deleted; the method is under Traps.

## Half done
Nothing.

## Not started
- No trial with a real arXiv PDF or a real arXiv answer. Nothing was ever fetched from arXiv; the samples are synthetic. The source is off until the owner enables it.
- Use of these modules in PRISM's routes and jobs: that is T-401 (t1b4), not this task.

## Open findings
- arXiv documents no field for withdrawn papers in the API. `WITHDRAWN` and `WITHDRAWN_COMMENT` in `arxiv.py` go by wording, so an unusual notice is missed.
- pypdf sometimes loses a space between words ("invokedas"). I tried `space_width` 50 to 300: it splits far more words, so the default stays.
- Repeated page headers stay as short passages; tables lose their columns.
- From T-405: `GET /build/inbox` keeps showing work that was already used. Recording the use needs a migration.
- `pyproject.toml` and `uv.lock` also hold `python-multipart`, added by somebody else with `uv add`, which reformatted the list.

## Decisions, with reasons
- Encrypted files are refused even if they open without a password: contract v4.
- A file without `%%EOF` near its end is refused: an older revision would otherwise be read and the loss hidden.
- Unexplained characters show as "\ufffd" and give a warning. They were first dropped silently ("file" became "le"), which breaks quotes.
- No full Unicode normalisation: "10²" would become "102".
- `title` only from the file's metadata, never guessed from the layout.
- arXiv: no DTD, no compressed answers (a small one could unpack past 2 MB), addresses built from the identifier, typed operators not passed on.
- BibTeX keys contain part of the paper's id, so they do not depend on the other exported papers. `doi`, `eprint` and `url` are not backslash-escaped.

## Traps
- **Always set `ATLAS_TEST_DB`.** Without it the tests use and empty `atlas_test`. It happened to me once.
- One pytest run at a time per database; different databases can run in parallel. These three test files use no database.
- `extract_child.py` is copied into a temporary folder and runs there alone: standard library and pypdf only, no `atlas` imports.
- `uv add` reformats `pyproject.toml`. I used `uv add --no-sync` and then `uv pip install`, so that the optional torch packages in the shared `.venv` were not at risk.
- httpx: `Response(content=...)` cannot be read with `aiter_raw`; the tests use `reply()` with a stream.
- The shell is zsh: an unquoted variable with several paths is not split; use an array.
- Deliberate breaks: copy `src`, `tests` and `pyproject.toml` to a scratch `apps/api`, link `Atlas_build` and `curriculum` at the root of the copy, set `ATLAS_DATA=/Users/sunny/atlas/.data` and `PYTHONPATH=<copy>/src`, and use the main `.venv`. First check that the unbroken copy passes, otherwise every "failed" means nothing.

## Databases
`atlas_test_vector`, `atlas_test_signal`, `atlas_test_foundry`, for the agents of the same names. They were at revision 006 when I last looked, during T-405. T-406 changed none.

## For t1b4 (T-401)
- Signatures and integration notes: `out/T-406.md`. I asked t1b3 to pass the signatures on and do not know whether t1b4 has read them.
- Timeouts: `paper_extract` at least 75 s, search at least 120 s.

## Exact next step
None for the successor until t1b3 accepts T-406 or sends findings. t1b3: run the commands above, then commit the files listed, with `pyproject.toml` and `uv.lock`.
