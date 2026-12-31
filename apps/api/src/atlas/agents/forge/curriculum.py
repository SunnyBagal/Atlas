from graphlib import TopologicalSorter
from uuid import uuid5

import yaml

from atlas.core.auth import digest
from atlas.core.db import ROOT, WORKSPACE, encode, execute, first, one


def key(kind, slug):
    return str(uuid5(WORKSPACE, kind + "/" + slug))


def load(root):
    def read(path):
        return yaml.safe_load((root / path).read_text())

    graph = read("skills.yaml")
    sorted_skills = list(
        TopologicalSorter(
            {s["slug"]: s["prerequisites"] for s in graph["skills"]}
        ).static_order()
    )
    skills = {}
    for s in graph["skills"]:
        slug = s["slug"]
        skills[slug] = s | {"id": key("skill", slug), "lesson_ids": []}
    if set(skills) != set(sorted_skills):
        raise ValueError("Unknown prerequisite")
    lessons = {}
    exercises = {}
    for path in sorted((root / "lessons").glob("*/lesson.yaml")):
        lesson = read(path)
        id = key("lesson", lesson["slug"])
        skill = skills[lesson["skill"]]
        skill["lesson_ids"].append(id)
        lesson.update(id=id, skill_id=skill["id"], exercise_ids=[])
        for section in lesson["sections"]:
            section["id"] = key(id, section["slug"])
        lessons[id] = lesson
        for slug in lesson["exercises"]:
            folder = root / "exercises" / slug
            e = read(folder / "exercise.yaml")
            eid = key("exercise", slug)
            if eid in exercises or e["slug"] != slug:
                raise ValueError("Duplicate exercise")
            e.update(
                id=eid,
                skill_id=skills[e["skill"]]["id"],
                lesson_id=id,
                prompt_md=(folder / "prompt.md").read_text(),
                starter_code=None,
                solution=None,
            )
            if e["kind"] == "code":
                for field, file in [
                    ("starter_code", "starter"),
                    ("solution", "solution"),
                    ("test_visible", "test_visible"),
                    ("test_hidden", "test_hidden"),
                ]:
                    e[field] = (folder / (file + ".py")).read_text()
            exercises[eid] = e
            lesson["exercise_ids"].append(eid)

    def linked(path, field):
        return {
            key(field, r["slug"]): r
            | {"id": key(field, r["slug"]), "skill_id": skills[r["skill"]]["id"]}
            for r in read(path)[field]
        }

    return {
        "tracks": graph["tracks"],
        "skills": skills,
        "lessons": lessons,
        "diagnostic": linked("diagnostic.yaml", "questions"),
        "reviews": linked("reviews.yaml", "items"),
        "order": sorted_skills,
    }, exercises


async def import_curriculum(db, root=ROOT / "curriculum"):
    if not (root / "skills.yaml").exists():
        return
    data, exercises = load(root)
    h = digest(encode([data, exercises]))
    if await first(db, "select id from learn.curricula where active and hash=:h", h=h):
        return
    for skill in data["skills"].values():
        await execute(
            db,
            "insert into learn.skills(id,slug) values(:id,:s) on conflict do nothing",
            id=skill["id"],
            s=skill["slug"],
        )
    versions = {}
    for eid, e in exercises.items():
        eh = digest(encode(e))
        old = await first(
            db,
            "select id,hash,version from learn.exercise_versions where exercise_id=:i order by version desc limit 1",
            i=eid,
        )
        if not old or old["hash"] != eh:
            old = await one(
                db,
                "insert into learn.exercise_versions(exercise_id,skill_id,version,hash,content) values(:i,:s,:v,:h,:c) returning id",
                i=eid,
                s=e["skill_id"],
                v=old["version"] + 1 if old else 1,
                h=eh,
                c=encode(e),
            )
        versions[eid] = str(old["id"])
    await execute(db, "update learn.curricula set active=false where active")
    await execute(
        db,
        "insert into learn.curricula(hash,content,active) values(:h,:c,true) on conflict(hash) do update set active=true,content=excluded.content",
        h=h,
        c=encode(data | {"versions": versions}),
    )


async def active(db):
    return (await one(db, "select content from learn.curricula where active"))[
        "content"
    ]
