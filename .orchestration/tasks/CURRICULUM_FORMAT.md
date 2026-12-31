# Curriculum file format v1 (writer: atlas-curriculum, reader: atlas-backend)
    curriculum/
      skills.yaml        tracks: [{slug,title}]; skills: [{slug,track,title,description,position,prerequisites:[slug]}]   (acyclic)
      diagnostic.yaml    questions: [{slug,skill,kind: choice|text,prompt_md,options:[{id,text}]|null,answer: id|null,explanation_md}]
      reviews.yaml       items: [{slug,skill,prompt_md,reference_md}]
      lessons/<slug>/lesson.yaml   {slug,skill,title,objective,est_minutes,sections:[{slug,kind,title,body_md,code|null,options|null,answer|null,explanation_md|null}],exercises:[slug]}
      exercises/<slug>/exercise.yaml  {slug,skill,title,kind: code|written,timeout_s,needs_torch,hints:[md,md,md],solution_md,tests:[{name,description,hidden}],rubric:[str]}
      exercises/<slug>/prompt.md, starter.py, solution.py, test_visible.py, test_hidden.py   (code exercises)
Section kinds: intuition, concept, example, prediction, practice, recap. `answer`/`explanation_md`, hidden tests and solutions are never sent to the client before the learner earns them.

Tests are plain functions `def test_<name>() -> None` using `assert` with a helpful message, importing the learner's code with `from submission import ...`. No pytest features. Names match `tests[].name`.

Runner (backend): fresh temp dir with `submission.py` + allowed test files, read-only runtime, no network, CPU only, wall timeout `timeout_s`, memory and output caps. A harness imports each test file, runs tests in definition order and writes results to a separate result file, so learner prints cannot forge them. An import error marks tests `error`, never passed. `run` copies visible tests only.

## Clarifications (v1.1)
- Written exercises contain only `exercise.yaml` and `prompt.md`; `tests: []`, and `solution_md` is the model answer. Their attempts are never auto-`passed`: they end `unverified` until graded against the rubric.
- `wrong_*.py` files are for `validate.py` only. The importer ignores them and the API never exposes them. `validate.py`, `requirements.txt` and `.venv` are also ignored.
