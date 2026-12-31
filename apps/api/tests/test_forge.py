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
