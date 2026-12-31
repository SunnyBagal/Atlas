"""Validate the FORGE curriculum: schema, references, code samples and exercises.

    curriculum/.venv/bin/python curriculum/validate.py            # everything
    curriculum/.venv/bin/python curriculum/validate.py paired-scorer shapes-broadcasting

Slugs of lessons or exercises (or `diagnostic`, `reviews`) limit which code is executed. The
schema and references of everything are always checked.

Conventions enforced here on top of CURRICULUM_FORMAT.md:
- A ```python fence (or a section's `code`) is a complete program and is executed. Lines of
  the form `# -> text` state its printed output, in order, and must match stdout exactly.
  Use a ```py fence for fragments that cannot run alone; those are only parsed.
- `code` in a prediction (or a ```python fence in a diagnostic question) must not state its
  output. Every line it prints must appear in `explanation_md` instead.
- `wrong_*.py` files start with a docstring naming the mistake. Each must import cleanly and
  fail. At least one per exercise must pass every visible test and fail a hidden one.
"""

from __future__ import annotations

import argparse
import ast
import contextlib
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import warnings
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import yaml

ROOT = Path(__file__).resolve().parent
KINDS = ("intuition", "concept", "example", "prediction", "practice", "recap")
MAX_SECONDS = 5.0
SLUG = re.compile(r"[a-z0-9]+(-[a-z0-9]+)*\Z")
FENCE = re.compile(r"^```(\w*)[^\n]*\n(.*?)^```", re.S | re.M)
EXPECTED = re.compile(r"#\s->\s?(.*)$")

errors: list[str] = []


def fail(where: str, message: str) -> None:
    errors.append(f"{where}: {message}")


class StrictLoader(yaml.SafeLoader):
    """SafeLoader that rejects duplicate keys instead of keeping the last one."""


def _mapping(loader: StrictLoader, node: yaml.MappingNode) -> dict[Any, Any]:
    keys = [loader.construct_object(k) for k, _ in node.value]
    for key in keys:
        if keys.count(key) > 1:
            raise yaml.YAMLError(f"duplicate key {key!r} at line {node.start_mark.line + 1}")
    return loader.construct_mapping(node, deep=True)


StrictLoader.add_constructor(yaml.resolver.BaseResolver.DEFAULT_MAPPING_TAG, _mapping)


def load(path: Path) -> Any:
    try:
        return yaml.load(path.read_text(encoding="utf-8"), Loader=StrictLoader)
    except (OSError, yaml.YAMLError) as exc:
        fail(str(path.relative_to(ROOT)), f"cannot load: {exc}")
        return None


# --- schema -----------------------------------------------------------------

STR, INT, BOOL = str, int, bool
OPTIONS = "options"


def check(where: str, value: Any, schema: dict[str, Any]) -> bool:
    """Exact keys; a schema value is a type, a tuple (type, None) or a one-item list."""
    if not isinstance(value, dict):
        fail(where, "expected a mapping")
        return False
    ok = True
    if value.keys() != schema.keys():
        fail(where, f"keys: missing {sorted(schema.keys() - value.keys())}, "
                    f"unknown {sorted(value.keys() - schema.keys())}")
        return False
    for key, rule in schema.items():
        item = value[key]
        nullable = isinstance(rule, tuple)
        if nullable:
            if item is None:
                continue
            rule = rule[0]
        if rule == OPTIONS:
            good = isinstance(item, list) and len(item) >= 2 and all(
                isinstance(o, dict) and o.keys() == {"id", "text"}
                and all(type(v) is str and v.strip() for v in o.values()) for o in item)
            if good and len({o["id"] for o in item}) != len(item):
                good = False
        elif isinstance(rule, list):
            good = isinstance(item, list) and all(type(v) is rule[0] for v in item)
        else:
            good = type(item) is rule and (rule is not str or bool(item.strip()))
        if not good:
            fail(f"{where}.{key}", f"invalid value {str(item)[:60]!r}")
            ok = False
    if ok and "slug" in value and not SLUG.match(value["slug"]):
        fail(where, f"bad slug {value['slug']!r}")
        ok = False
    return ok


def unique(where: str, items: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    seen: dict[str, dict[str, Any]] = {}
    for item in items:
        if item["slug"] in seen:
            fail(where, f"duplicate slug {item['slug']}")
        seen[item["slug"]] = item
    return seen


def check_answer(where: str, item: dict[str, Any]) -> None:
    ids = [o["id"] for o in item["options"] or []]
    if item["answer"] not in ids:
        fail(where, f"answer {item['answer']!r} is not one of {ids}")


# --- code samples -----------------------------------------------------------

def run_sample(where: str, code: str) -> list[str] | None:
    out = io.StringIO()
    try:
        with contextlib.redirect_stdout(out), warnings.catch_warnings():
            warnings.simplefilter("ignore")
            exec(compile(code, where, "exec"), {"__name__": "__sample__"})
    except Exception as exc:  # noqa: BLE001 - report any sample failure
        fail(where, f"sample raised {type(exc).__name__}: {exc}")
        return None
    return [line.rstrip() for line in out.getvalue().splitlines()]


def check_sample(where: str, code: str) -> None:
    stated = [m.group(1).rstrip() for line in code.splitlines() if (m := EXPECTED.search(line))]
    actual = run_sample(where, code)
    if actual is not None and stated != actual:
        fail(where, f"stated output {stated} but got {actual}")


def check_question(where: str, code: str, explanation: str) -> None:
    if any(EXPECTED.search(line) for line in code.splitlines()):
        fail(where, "question code gives away its output")
    actual = run_sample(where, code)
    if actual == []:
        fail(where, "question code prints nothing")
    for line in actual or []:
        if line.strip() not in explanation:
            fail(where, f"output line {line!r} is not in the explanation")


def check_markdown(where: str, text: str, question_for: str | None = None) -> None:
    if text.count("```") % 2:
        fail(where, "unbalanced code fence")
    for number, (lang, code) in enumerate(FENCE.findall(text), 1):
        spot = f"{where}[fence {number}]"
        if lang == "python":
            if question_for is None:
                check_sample(spot, code)
            else:
                check_question(spot, code, question_for)
        elif lang == "py":
            try:
                ast.parse(code)
            except SyntaxError as exc:
                fail(spot, f"fragment does not parse: {exc}")
        elif lang not in ("text", "json", "jsonl"):
            fail(spot, f"fence language {lang!r} is not python, py, text, json or jsonl")


# --- exercises --------------------------------------------------------------

HARNESS = r'''
import contextlib, importlib, io, json, sys, time
workdir, result_path, *modules = sys.argv[1:]
sys.path.insert(0, workdir)
results = []
for module_name in modules:
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            module = importlib.import_module(module_name)
    except BaseException as exc:
        results.append([module_name, None, "error", f"{type(exc).__name__}: {exc}", 0])
        continue
    for name, test in list(vars(module).items()):
        if not (name.startswith("test_") and callable(test)):
            continue
        start = time.perf_counter()
        try:
            with contextlib.redirect_stdout(io.StringIO()):
                test()
            status, message = "passed", ""
        except AssertionError as exc:
            status, message = "failed", str(exc)
        except BaseException as exc:
            status, message = "error", f"{type(exc).__name__}: {exc}"
        results.append([module_name, name, status, message, time.perf_counter() - start])
with open(result_path, "w") as handle:
    json.dump({"tests": results, "cpu_s": time.process_time()}, handle)
'''


def run_tests(folder: Path, submission: Path, timeout: float) -> tuple[list[list[Any]] | None, float]:
    """Return (test results or None, seconds). Seconds are the CPU time of the test process,
    because wall time depends on what else the machine is doing. Without results it is wall time."""
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp) / "work"
        work.mkdir()
        (work / "submission.py").write_text(submission.read_text(encoding="utf-8"), encoding="utf-8")
        for name in ("test_visible.py", "test_hidden.py"):
            (work / name).write_text((folder / name).read_text(encoding="utf-8"), encoding="utf-8")
        result = Path(tmp) / "result.json"
        env = {k: v for k, v in os.environ.items() if not k.startswith("PYTHON")}
        env["OMP_NUM_THREADS"] = "1"
        start = time.perf_counter()
        try:
            subprocess.run([sys.executable, "-I", "-c", HARNESS, str(work), str(result),
                            "test_visible", "test_hidden"], cwd=work, env=env, timeout=timeout,
                           capture_output=True, check=False)
        except subprocess.TimeoutExpired:
            return None, time.perf_counter() - start
        if not result.exists():
            return None, time.perf_counter() - start
        report = json.loads(result.read_text())
        return report["tests"], report["cpu_s"]


def check_code_exercise(folder: Path, meta: dict[str, Any], pool: ThreadPoolExecutor) -> str:
    slug = meta["slug"]
    needed = ["prompt.md", "starter.py", "solution.py", "test_visible.py", "test_hidden.py"]
    missing = [n for n in needed if not (folder / n).is_file()]
    if missing:
        fail(slug, f"missing files {missing}")
        return f"{slug}: skipped"
    wrong = sorted(folder.glob("wrong_*.py"))
    if not wrong:
        fail(slug, "no wrong_*.py")

    declared = {"test_visible": [t["name"] for t in meta["tests"] if not t["hidden"]],
                "test_hidden": [t["name"] for t in meta["tests"] if t["hidden"]]}
    for module, names in declared.items():
        tree = ast.parse((folder / f"{module}.py").read_text(encoding="utf-8"))
        defined = [n.name for n in tree.body
                   if isinstance(n, ast.FunctionDef) and n.name.startswith("test_")]
        if defined != names or not names:
            fail(slug, f"{module}.py defines {defined}, exercise.yaml lists {names}")
        for node in ast.walk(tree):
            if isinstance(node, ast.Assert) and node.msg is None:
                fail(slug, f"{module}.py:{node.lineno} assert has no message")

    solution_lines = {line.strip() for line in (folder / "solution.py").read_text().splitlines()}
    solution_lines -= {line.strip() for line in (folder / "starter.py").read_text().splitlines()}
    for number, hint in enumerate(meta["hints"], 1):
        for line in solution_lines:
            if len(line) > 24 and line in hint:
                fail(slug, f"hint {number} contains the solution line {line!r}")

    runs = {path: pool.submit(run_tests, folder, path, meta["timeout_s"])
            for path in [folder / "solution.py", folder / "starter.py", *wrong]}
    results, elapsed = runs[folder / "solution.py"].result()
    if results is None:
        fail(slug, f"solution produced no result after {elapsed:.1f}s")
    else:
        for module, name, status, message, _ in results:
            if status != "passed":
                fail(slug, f"solution: {module}.{name} {status}: {message[:300]}")
        if elapsed > MAX_SECONDS:
            fail(slug, f"solution used {elapsed:.1f}s of CPU, limit {MAX_SECONDS}s")

    summary = []
    hidden_only = False
    for path in [folder / "starter.py", *wrong]:
        if path in wrong and not ast.get_docstring(ast.parse(path.read_text(encoding="utf-8"))):
            fail(slug, f"{path.name} has no docstring naming the mistake")
        results, wrong_elapsed = runs[path].result()
        if results is None:
            fail(slug, f"{path.name} produced no result after {wrong_elapsed:.1f}s")
            continue
        if any(name is None for _, name, *_ in results):
            fail(slug, f"{path.name} does not import: {results}")
        bad = {module: sum(1 for m, _, s, *_ in results if m == module and s != "passed")
               for module in declared}
        if not any(bad.values()):
            fail(slug, f"{path.name} passes every test")
        if path in wrong and not bad["test_visible"] and bad["test_hidden"]:
            hidden_only = True
        summary.append(f"{path.stem} fails {bad['test_visible']}v+{bad['test_hidden']}h")
    if not hidden_only:
        fail(slug, "no wrong_*.py passes the visible tests and fails a hidden one")
    return f"{slug}: solution {elapsed:.1f}s CPU; " + ", ".join(summary)


# --- top level --------------------------------------------------------------

def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("slugs", nargs="*", metavar="SLUG",
                        help="execute code for these lessons or exercises only")
    parser.add_argument("--jobs", type=int, default=4, help="submissions tested in parallel")
    args = parser.parse_args()
    only = set(args.slugs)
    known = {p.name for kind in ("lessons", "exercises") for p in (ROOT / kind).glob("*")}
    if unknown := only - known - {"diagnostic", "reviews"}:
        parser.error(f"unknown slug: {', '.join(sorted(unknown))}")

    def selected(slug: str) -> bool:
        return not only or slug in only

    started = time.perf_counter()

    # Skills
    data = load(ROOT / "skills.yaml") or {}
    skills: dict[str, dict[str, Any]] = {}
    if check("skills.yaml", data, {"tracks": [dict], "skills": [dict]}):
        tracks = [t for t in data["tracks"] if check("track", t, {"slug": STR, "title": STR})]
        rows = [s for s in data["skills"] if check(f"skill {s.get('slug')}", s, {
            "slug": STR, "track": STR, "title": STR, "description": STR, "position": INT,
            "prerequisites": [str]})]
        unique("tracks", tracks)
        skills = unique("skills", rows)
        names = {t["slug"] for t in tracks}
        for skill in rows:
            if skill["track"] not in names:
                fail(skill["slug"], f"unknown track {skill['track']}")
            for pre in skill["prerequisites"]:
                if pre not in skills:
                    fail(skill["slug"], f"unknown prerequisite {pre}")
        for track in names:
            positions = [s["position"] for s in rows if s["track"] == track]
            if len(set(positions)) != len(positions):
                fail(track, "duplicate positions")
        done: set[str] = set()
        while ready := [s for s in skills if s not in done
                        and all(p in done or p not in skills for p in skills[s]["prerequisites"])]:
            done.update(ready)
        if len(done) != len(skills):
            fail("skills", f"prerequisite cycle among {sorted(skills.keys() - done)}")

    # Lessons
    lessons: list[dict[str, Any]] = []
    owner: dict[str, str] = {}
    for path in sorted((ROOT / "lessons").glob("*/lesson.yaml")):
        lesson = load(path)
        slug = path.parent.name
        if lesson is None or not check(f"lesson {slug}", lesson, {
                "slug": STR, "skill": STR, "title": STR, "objective": STR, "est_minutes": INT,
                "sections": [dict], "exercises": [str]}):
            continue
        lessons.append(lesson)
        if lesson["slug"] != slug:
            fail(slug, "slug does not match its folder")
        if lesson["skill"] not in skills:
            fail(slug, f"unknown skill {lesson['skill']}")
        if not 1 <= len(lesson["exercises"]) <= 3:
            fail(slug, "needs 1-3 exercises")
        for exercise in lesson["exercises"]:
            if exercise in owner:
                fail(slug, f"exercise {exercise} already belongs to {owner[exercise]}")
            owner[exercise] = slug
        sections = [s for s in lesson["sections"] if check(f"{slug}/{s.get('slug')}", s, {
            "slug": STR, "kind": STR, "title": STR, "body_md": STR, "code": (STR, None),
            "options": (OPTIONS, None), "answer": (STR, None), "explanation_md": (STR, None)})]
        unique(slug, sections)
        for kind in KINDS:
            if kind not in [s["kind"] for s in sections]:
                fail(slug, f"no {kind} section")
        for section in sections:
            where = f"{slug}/{section['slug']}"
            if section["kind"] not in KINDS:
                fail(where, f"unknown kind {section['kind']}")
            graded = [section["options"], section["answer"], section["explanation_md"]]
            if section["kind"] == "prediction":
                if None in graded:
                    fail(where, "prediction needs options, answer and explanation_md")
                    continue
                check_answer(where, section)
            elif any(v is not None for v in graded):
                fail(where, "only predictions carry options, answer or explanation_md")
            if selected(slug):
                check_markdown(where, section["body_md"])
                if section["explanation_md"]:
                    check_markdown(where + "/explanation", section["explanation_md"])
                if section["code"] and section["kind"] == "prediction":
                    check_question(where, section["code"], section["explanation_md"])
                elif section["code"]:
                    check_sample(where, section["code"])
    unique("lessons", lessons)
    taught = {lesson["skill"] for lesson in lessons}
    for slug in sorted(taught & skills.keys()):
        for pre in skills[slug]["prerequisites"]:
            if pre not in taught:
                fail(slug, f"taught skill depends on {pre}, which has no lesson")

    # Diagnostic
    data = load(ROOT / "diagnostic.yaml") or {}
    if check("diagnostic.yaml", data, {"questions": [dict]}):
        questions = [q for q in data["questions"] if check(f"diagnostic {q.get('slug')}", q, {
            "slug": STR, "skill": STR, "kind": STR, "prompt_md": STR, "options": (OPTIONS, None),
            "answer": (STR, None), "explanation_md": STR})]
        unique("diagnostic", questions)
        if not 12 <= len(questions) <= 16:
            fail("diagnostic", f"{len(questions)} questions, expected 12-16")
        for q in questions:
            where = f"diagnostic {q['slug']}"
            if q["skill"] not in skills:
                fail(where, f"unknown skill {q['skill']}")
            if q["kind"] == "choice":
                check_answer(where, q)
            elif q["kind"] != "text" or q["options"] is not None or q["answer"] is not None:
                fail(where, "kind must be choice, or text with null options and answer")
            if selected("diagnostic"):
                check_markdown(where, q["prompt_md"], question_for=q["explanation_md"])
                check_markdown(where + "/explanation", q["explanation_md"])

    # Reviews
    data = load(ROOT / "reviews.yaml") or {}
    if check("reviews.yaml", data, {"items": [dict]}):
        items = [i for i in data["items"] if check(f"review {i.get('slug')}", i, {
            "slug": STR, "skill": STR, "prompt_md": STR, "reference_md": STR})]
        unique("reviews", items)
        for item in items:
            if item["skill"] not in skills:
                fail(f"review {item['slug']}", f"unknown skill {item['skill']}")
            if selected("reviews"):
                check_markdown(f"review {item['slug']}", item["prompt_md"])
                check_markdown(f"review {item['slug']}/reference", item["reference_md"])
        for skill in sorted(taught):
            count = sum(i["skill"] == skill for i in items)
            if count < 3:
                fail(skill, f"{count} review items, expected at least 3")

    # Exercises
    code: list[tuple[Path, dict[str, Any]]] = []
    exercises: list[dict[str, Any]] = []
    for path in sorted((ROOT / "exercises").glob("*/exercise.yaml")):
        folder, slug = path.parent, path.parent.name
        meta = load(path)
        if meta is None or not check(f"exercise {slug}", meta, {
                "slug": STR, "skill": STR, "title": STR, "kind": STR, "timeout_s": INT,
                "needs_torch": BOOL, "hints": [str], "solution_md": STR, "tests": [dict],
                "rubric": [str]}):
            continue
        exercises.append(meta)
        if meta["slug"] != slug:
            fail(slug, "slug does not match its folder")
        if slug not in owner:
            fail(slug, "exercise is not listed by any lesson")
        elif meta["skill"] != next(x["skill"] for x in lessons if x["slug"] == owner[slug]):
            fail(slug, "skill differs from its lesson's skill")
        if len(meta["hints"]) != 3 or not all(h.strip() for h in meta["hints"]):
            fail(slug, "needs exactly three hints")
        if not meta["rubric"]:
            fail(slug, "empty rubric")
        if not all([check(f"{slug} test", t, {"name": STR, "description": STR, "hidden": BOOL})
                    for t in meta["tests"]]):
            continue
        if selected(slug):
            if (folder / "prompt.md").is_file():
                check_markdown(f"{slug}/prompt", (folder / "prompt.md").read_text(encoding="utf-8"))
            else:
                fail(slug, "missing prompt.md")
            check_markdown(f"{slug}/solution_md", meta["solution_md"])
        if meta["kind"] == "code":
            code.append((folder, meta))
        elif meta["kind"] != "written" or meta["tests"]:
            fail(slug, "kind must be code, or written with no tests")
    for slug in sorted(owner.keys() - {e["slug"] for e in exercises}):
        fail(owner[slug], f"unknown exercise {slug}")

    chosen = [pair for pair in code if selected(pair[1]["slug"])]
    # One small pool runs every submission; the outer threads only wait for their results.
    with ThreadPoolExecutor(args.jobs) as pool, ThreadPoolExecutor(len(chosen) or 1) as waiters:
        for line in waiters.map(lambda pair: check_code_exercise(*pair, pool), chosen):
            print(line)

    print(f"{len(skills)} skills, {len(lessons)} lessons, {len(exercises)} exercises "
          f"({len(chosen)} executed), {time.perf_counter() - started:.1f}s")
    for error in errors:
        print(f"ERROR {error}")
    print(f"FAILED: {len(errors)} error(s)" if errors else "OK")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
