import pytest

from atlas.agents.forge.curriculum import import_curriculum, key
from atlas.agents.forge.sandbox import SANDBOX
from atlas.core.db import ROOT, engine, execute
from atlas.core.jobs import claim
from atlas.worker import process


@pytest.mark.skipif(not SANDBOX.exists(), reason="requires sandbox")
async def test_forge(client):
    async with engine.begin() as db:
        await import_curriculum(db)
    skills = (await client.get("learn/skills")).json()
    assert skills["skills"]
    diag = (await client.get("learn/diagnostic")).json()
    q = diag["questions"][0]
    assert "answer" not in q
    road = (
        await client.post(
            "learn/diagnostic",
            json={
                "answers": [{"question_id": q["id"], "answer": "a", "confidence": 3}]
            },
        )
    ).json()["roadmap"]
    assert (await client.put("learn/roadmap", json=road)).status_code == 200
    lesson = (await client.get("learn/lessons")).json()["items"][0]
    assert "answer" not in lesson["sections"][0]
    slug = "outcome-report"
    eid = key("exercise", slug)
    url = f"learn/exercises/{eid}"
    ex = (await client.get(url)).json()
    assert not ex["cycle"]["assisted"] and "solution" not in ex
    code = (ROOT / "curriculum/exercises" / slug / "solution.py").read_text()
    body = {"code": code, "exercise_id": eid, "no_ai": True, "mode": "submit"}
    a = (await client.post("learn/attempts", json=body)).json()
    async with engine.begin() as db:
        j = await claim(db)
    await process(j)
    result = (await client.get("learn/attempts/" + a["id"])).json()
    assert result["status"] == "passed", result
    evidence = (await client.get("learn/evidence")).json()["rows"]
    summaries = [i["summary"] for row in evidence for i in row["items"]]
    assert summaries == [ex["title"] + " · unaided · passed"]
    review = (await client.get("learn/reviews")).json()["items"][0]
    review_url = "learn/reviews/" + review["id"]
    async with engine.begin() as db:
        await execute(
            db,
            "update learn.skills set independent_at=now()-interval '8 days' where state='independent'",
        )
        await execute(db, "update learn.review_items set due_at=now()")
    due = [
        n
        for n in (await client.get("notifications")).json()["items"]
        if n["kind"] == "review_due"
    ]
    assert len(due) == 1 and due[0]["title"].endswith(("review due", "reviews due"))
    for rating, state in [(3, "retained"), (1, "independent")]:
        await client.post(review_url + "/reveal", json={"answer": "synthetic"})
        assert (
            await client.post(review_url + "/grade", json={"rating": rating})
        ).json()["skill_state"] == state
    await client.post(url + "/hints", json={"level": 1})
    assert (await client.post("learn/attempts", json=body)).json()["assisted"]
    assert not (await client.post(url + "/reset")).json()["cycle"]["assisted"]
    await client.post(url + "/solution", json={"confirm": True})
    assert (await client.post(url + "/reset")).json()["cycle"]["assisted"]
    art = (
        await client.post(
            "learn/artifacts", json={"title": "synthetic", "attempt_id": a["id"]}
        )
    ).json()
    assert (
        await client.post(
            "learn/artifacts/" + art["id"] + "/share", json={"to": "vector"}
        )
    ).json()["status"] == "needs_approval"


async def diagnostic_road(client):
    target = key("skill", "task-spec-denominators")
    questions = (await client.get("learn/diagnostic")).json()["questions"]
    q = next(q for q in questions if q["skill_id"] == target)
    response = await client.post(
        "learn/diagnostic",
        json={
            "answers": [
                {
                    "question_id": q["id"],
                    "confidence": 0,
                    "answer": "synthetic wrong answer",
                }
            ]
        },
    )
    assert response.status_code == 200
    return response.json()["roadmap"]


async def test_progress_follows_passes_without_reordering(client):
    road = await diagnostic_road(client)
    target = key("skill", "task-spec-denominators")
    ordered = sorted(road["items"], key=lambda i: i["skill_id"] != target)
    assert len(ordered) >= 3
    for pos, item in enumerate(ordered, 1):
        item.update(
            position=pos, locked=pos == 2, status="next" if pos == 1 else "later"
        )
    road = (await client.put("learn/roadmap", json=road | {"items": ordered})).json()
    # Assisted work still needs an independent pass.
    from atlas.agents.forge.study import record

    async with engine.begin() as db:
        await record(
            db, {"skill_id": target, "mode": "submit", "assisted": True}, "passed"
        )
    current = (await client.get("learn/roadmap")).json()
    assert current["items"][0]["status"] == "next"
    async with engine.begin() as db:
        await record(
            db, {"skill_id": target, "mode": "submit", "assisted": False}, "passed"
        )
    after = (await client.get("learn/roadmap")).json()
    assert after["version"] > current["version"]
    assert [i["status"] for i in after["items"][:3]] == ["done", "next", "later"]
    assert sum(i["status"] == "next" for i in after["items"]) == 1
    assert [(i["skill_id"], i["position"], i["locked"]) for i in after["items"]] == [
        (i["skill_id"], i["position"], i["locked"]) for i in ordered
    ]
    again = await diagnostic_road(client)
    assert [i["skill_id"] for i in again["items"]] == [i["skill_id"] for i in ordered]
    assert again["items"][1]["locked"] and again["items"][0]["status"] == "done"
    async with engine.begin() as db:
        await execute(db, "update learn.skills set state='retained'")
    assert all(
        i["status"] == "done"
        for i in (await client.get("learn/roadmap")).json()["items"]
    )


async def test_diagnostic_reason_and_next(client):
    road = await diagnostic_road(client)
    chosen = next(i for i in road["items"] if i["status"] == "next")
    assert (
        "answer" in chosen["reason"].lower()
        and "diagnostic" not in chosen["reason"].lower()
    )
    picked = next(i for i in reversed(road["items"]) if i != chosen)
    picked["status"] = "next"
    saved = (await client.put("learn/roadmap", json=road)).json()
    assert [i for i in saved["items"] if i["status"] == "next"] == [picked]
    for item in saved["items"]:
        item["locked"] = True
    locked = (await client.put("learn/roadmap", json=saved)).json()
    assert [i["skill_id"] for i in locked["items"] if i["status"] == "next"] == [
        picked["skill_id"]
    ]
    # The owner may skip a skill. Reading the list again does not undo that.
    for item in locked["items"]:
        if item["skill_id"] == picked["skill_id"]:
            item["status"] = "done"
    await client.put("learn/roadmap", json=locked)
    items = (await client.get("learn/roadmap")).json()["items"]
    assert (
        next(i for i in items if i["skill_id"] == picked["skill_id"])["status"]
        == "done"
    )
    assert sum(i["status"] == "next" for i in items) == 1


async def test_only_submissions_count(client):
    target = key("skill", "task-spec-denominators")
    for mode in ("run", "submit", "run"):
        response = await client.post(
            "learn/attempts",
            json={
                "exercise_id": key("exercise", "outcome-report"),
                "code": "pass",
                "mode": mode,
                "no_ai": True,
            },
        )
        assert response.status_code == 202
    tries = (await client.get("learn/attempts")).json()["items"]
    assert len(tries) == 3
    skill = next(
        s
        for s in (await client.get("learn/skills")).json()["skills"]
        if s["id"] == target
    )
    assert skill["attempts"] == 1
    assert skill["last_attempt_at"] == next(
        t["created_at"] for t in tries if t["mode"] == "submit"
    )
