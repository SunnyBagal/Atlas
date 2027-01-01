"""HELM through the API on a real database. All records here are synthetic."""

import asyncio
import time
from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest
from fastapi import HTTPException
from sqlalchemy.exc import IntegrityError

from atlas.agents.helm import context, demo, store, work
from atlas.agents.helm.plugin import PLUGIN
from atlas.core import discovery
from atlas.core.chat import ToolRequest, tool_call
from atlas.core.db import engine, execute, one, rows
from atlas.core.jobs import claim
from atlas.core.records import artifact
from atlas.worker import process

DAY = "2027-06-07"  # A Monday, far from today, so the clock does not matter.
SECRET = "Zanzibar"
IST = ZoneInfo("Asia/Kolkata")


@pytest.fixture(autouse=True)
def no_ollama(monkeypatch):
    """Seeding asks Ollama for its models before every test. HELM never needs one."""

    async def offline():
        return None, set(), False

    monkeypatch.setattr(discovery, "inventory", offline)


@pytest.fixture(autouse=True)
def morning(monkeypatch):
    """It is 08:00 today for HELM, so results do not depend on when tests run."""
    set_clock(monkeypatch, 8)


def set_clock(monkeypatch, hour):
    fixed = datetime.now(IST).replace(hour=hour, minute=0, second=0, microsecond=0)
    for module in (store, work):
        monkeypatch.setattr(module, "now", lambda: fixed.astimezone(UTC))


async def ok(response, status=200):
    result = await response
    assert result.status_code == status, result.text
    return result.json() if result.content else None


async def fails(response, status, code=None):
    result = await response
    assert result.status_code == status, result.text
    if code:
        assert result.json()["error"]["code"] == code


async def add(client, title, minutes=60, **more):
    body = {
        "title": title,
        "status": "open",
        "finish_condition": f"{title} is finished",
        "estimate_minutes": minutes,
    }
    return await ok(client.post("chief/tasks", json=body | more))


async def edit(client, item, kind="tasks", **change):
    return await ok(
        client.patch(
            f"chief/{kind}/{item['id']}", json={"version": item["version"]} | change
        )
    )


async def available(client, minutes=240, **more):
    old = await ok(client.get("chief/availability"))
    week = dict.fromkeys(("mon", "tue", "wed", "thu", "fri", "sat", "sun"), minutes)
    body = {"version": old["version"], "weekly_minutes": week, "day_start": "09:00"}
    return await ok(
        client.put("chief/availability", json=body | {"buffer_percent": 0} | more)
    )


async def propose(client, day=DAY, **more):
    return await ok(client.post("chief/plans/propose", json={"date": day} | more))


async def accept(client, plan):
    return await ok(client.post(f"chief/plans/{plan['id']}/accept"))


def planned(plan):
    return [b["title"] for b in plan["blocks"] if b["kind"] == "task"]


def meeting(start, end, title="Call", **more):
    return {"title": title, "start_at": start, "end_at": end} | more


async def handoff(client, to="helm", sender="vector", decision="approve"):
    async with engine.begin() as db:
        a = await artifact(db, sender, "summary", "Application", "sample", None)
    h = await ok(
        client.post(
            "handoffs",
            json={
                "to": to,
                "intent": "follow up",
                "artifact_ids": [str(a["id"])],
                "expected_output": "task",
            },
        )
    )
    if decision:
        ask = await one_approval(client, h["approval_id"])
        await ok(
            client.post(
                f"approvals/{ask['id']}/decision",
                json={"decision": decision, "payload_hash": ask["payload_hash"]},
            )
        )
    return h, a


async def one_approval(client, id):
    found = (await ok(client.get("approvals")))["items"]
    return next(a for a in found if a["id"] == id)


async def test_mvp_flow(client):
    """Capture, edit, plan three outcomes, lock, replan, complete, review."""
    today = datetime.now(IST).date()
    monday = today - timedelta(days=today.weekday())
    assert (await ok(client.get("chief/today")))["first_run"]
    await available(client)
    goal = await ok(
        client.post("chief/goals", json={"title": "Get hired", "impact": 3})
    )
    text = "Train a small model 90m\nSend application 30m\nWrite project notes 60m\nPolish icons 120m"
    found = (await ok(client.post("chief/capture", json={"text": text})))["items"]
    assert [f["estimate_minutes"] for f in found] == [90, 30, 60, 120]
    assert (await ok(client.get("chief/tasks")))["items"] == []
    tasks = []
    for item in found:
        body = {k: item[k] for k in ("title", "due_on", "estimate_minutes")}
        t = await ok(client.post("chief/tasks", json=body))
        assert t["status"] == "inbox"
        goal_id = None if "icons" in t["title"] else goal["id"]
        tasks.append(
            await edit(
                client, t, status="open", finish_condition="Saved", goal_id=goal_id
            )
        )
    plan = await propose(client, str(today))
    assert [o["title"] for o in plan["top_outcomes"]] == [
        "Send application",
        "Write project notes",
        "Train a small model",
    ]
    assert [d["title"] for d in plan["deferred"]] == ["Polish icons"]
    assert plan["scheduled_minutes"] == 180 and plan["diff"] is None
    plan = await accept(client, plan)

    # Lock the notes at 18:00, then complete one task and plan again.
    block = next(b for b in plan["blocks"] if b["title"] == "Write project notes")
    at = datetime.combine(today, datetime.min.time(), IST) + timedelta(hours=18)
    plan = await ok(
        client.patch(
            f"chief/plans/{plan['id']}",
            json={
                "version": plan["version"],
                "blocks": [
                    {"id": block["id"], "start_at": at.isoformat(), "locked": True}
                ],
            },
        )
    )
    first = tasks[1]
    done = await ok(
        client.post(
            f"chief/tasks/{first['id']}/complete",
            json={"evidence": "Confirmation mail", "minutes": 25},
        )
    )
    assert done["status"] == "done" and done["actual_minutes"] == 25
    again = await propose(client, str(today))
    assert "Send application" not in str(again["blocks"]) + str(again["deferred"])
    kept = next(b for b in again["blocks"] if b["title"] == "Write project notes")
    assert kept["locked"] and datetime.fromisoformat(kept["start_at"]) == at
    assert [d["title"] for d in again["diff"]["removed"]] == ["Send application"]
    assert [d["block_id"] for d in again["diff"]["kept_locked"]] == [kept["id"]]
    again = await accept(client, again)
    old = await ok(client.get(f"chief/plans/{plan['id']}"))
    assert old["status"] == "superseded"
    view = await ok(client.get("chief/today"))
    assert view["plan"]["id"] == again["id"] and view["proposed"] is None

    review = await ok(client.post("chief/reviews", json={"week_start": str(monday)}))
    assert review["facts"]["completed"] == 1 and review["facts"]["actual_minutes"] == 25
    assert review["facts"]["by_goal"][0]["evidence"] == [
        {"title": "Send application: Confirmation mail", "ref": f"task:{first['id']}"}
    ]
    review = await edit(
        client, review, "reviews", achievement="Applied", improvement="Start early"
    )
    final = await ok(client.post(f"chief/reviews/{review['id']}/finalize"))
    assert final["status"] == "final" and final["achievement"] == "Applied"
    await fails(
        client.patch(
            f"chief/reviews/{final['id']}", json={"version": final["version"]}
        ),
        409,
    )
    same = await ok(client.post("chief/reviews", json={"week_start": str(monday)}))
    assert same == final


async def test_availability(client):
    empty = await ok(client.get("chief/availability"))
    assert empty["version"] == 0 and empty["weekly_minutes"]["mon"] is None
    saved = await available(client, 120)
    assert saved["version"] == 1 and saved["day_start"] == "09:00"
    await fails(client.put("chief/availability", json=empty), 409, "version_conflict")
    for bad in (
        {"buffer_percent": 51},
        {"day_start": "24:00"},
        {"weekly_minutes": {"mon": -1}},
    ):
        await fails(client.put("chief/availability", json={"version": 1} | bad), 422)
    url = f"chief/availability/{DAY}"
    unknown = await ok(client.put(url, json={"minutes": None}))
    assert unknown == {"date": DAY, "minutes": None, "overridden": True}
    assert (await propose(client))["rough"]
    assert (await ok(client.put(url, json={"minutes": 0})))["minutes"] == 0
    plan = await propose(client)
    assert plan["capacity_minutes"] == 0 and not plan["rough"]
    for _ in range(2):
        back = await ok(client.delete(url))
        assert back == {"date": DAY, "minutes": 120, "overridden": False}
    await fails(client.put("chief/availability/1900-01-01", json={"minutes": 1}), 422)


async def test_task_rules(client):
    await fails(client.post("chief/tasks", json={"title": "x", "status": "open"}), 422)
    await fails(client.post("chief/tasks", json={"title": "  "}), 422)
    await fails(client.post("chief/tasks", json={"title": "x", "status": "done"}), 422)
    t = await add(client, "Write")
    await fails(
        client.patch(f"chief/tasks/{t['id']}", json={"version": 9}),
        409,
        "version_conflict",
    )
    for bad in ({"finish_condition": None}, {"status": "blocked"}, {"title": None}):
        await fails(
            client.patch(f"chief/tasks/{t['id']}", json={"version": 1} | bad), 422
        )
    t = await edit(client, t, status="blocked", blocked_reason="No key")
    t = await edit(client, t, status="open")
    assert t["blocked_reason"] is None
    t = await ok(
        client.post(f"chief/tasks/{t['id']}/time", json={"minutes": 30, "on": DAY})
    )
    assert t["actual_minutes"] == 30
    url = f"chief/tasks/{t['id']}/complete"
    await fails(client.post(url, json={"evidence": " "}), 422)
    t = await ok(client.post(url, json={"evidence": "Link"}))
    await fails(client.post(url, json={"evidence": "Link"}), 409)
    await fails(
        client.patch(
            f"chief/tasks/{t['id']}", json={"version": t["version"], "status": "open"}
        ),
        409,
    )
    t = await edit(client, t, notes="Checked")
    assert t["status"] == "done" and t["completion_evidence"] == "Link"
    t = await ok(client.post(f"chief/tasks/{t['id']}/reopen"))
    assert t["status"] == "open" and t["completed_at"] is None
    await fails(client.post(f"chief/tasks/{t['id']}/reopen"), 409)
    await ok(client.delete(f"chief/tasks/{t['id']}"), 204)
    await fails(client.get(f"chief/tasks/{t['id']}"), 404)


async def test_task_filters_and_pages(client):
    project = await ok(client.post("chief/projects", json={"title": "Atlas"}))
    a = await add(client, "Alpha", due_on="2027-06-01", project_id=project["id"])
    b = await add(client, "Beta", due_on="2027-06-09", notes="alpha too")
    await ok(client.post("chief/tasks", json={"title": "Gamma"}))

    async def titles(query):
        found = await ok(client.get("chief/tasks?" + query))
        return [t["title"] for t in found["items"]]

    assert await titles("q=ALPHA") == ["Alpha", "Beta"]
    assert await titles("q=%25") == []
    assert await titles("due_before=2027-06-09") == ["Alpha"]
    assert await titles(f"project_id={project['id']}") == ["Alpha"]
    assert await titles("status=inbox") == ["Gamma"]
    page = await ok(client.get("chief/tasks?limit=2"))
    assert [t["id"] for t in page["items"]] == [a["id"], b["id"]]
    assert await titles(f"limit=2&cursor={page['next_cursor']}") == ["Gamma"]


async def test_same_source_and_key_return_the_same_task(client):
    source = {
        "agent": "lens",
        "kind": "comparison",
        "external_id": "7",
        "href": "/lens",
    }
    a = await add(client, "Check gate", source=source)
    b = await add(client, "Other title", source=source)
    assert a["id"] == b["id"] and b["title"] == "Check gate" and b["source"] == source
    key = {"Idempotency-Key": "k"}
    body = {"title": "Once"}
    one_, two = [
        await ok(client.post("chief/tasks", json=body, headers=key)) for _ in "ab"
    ]
    assert one_ == two
    await fails(
        client.post("chief/tasks", json={"title": "New"}, headers=key),
        409,
        "idempotency_conflict",
    )
    for bad in (
        {"kind": "handoff"},
        {"href": "javascript:alert(1)"},
        {"href": "//evil.test"},
        {"agent": "x"},
    ):
        await fails(
            client.post("chief/tasks", json={"title": "x", "source": source | bad}), 422
        )


async def test_dependencies(client):
    a = await add(client, "A")
    b = await add(client, "B", depends_on=[a["id"]])
    c = await add(client, "C", depends_on=[b["id"]])
    for wanted in ([c["id"]], [a["id"]]):
        body = {"version": a["version"], "depends_on": wanted}
        await fails(
            client.patch(f"chief/tasks/{a['id']}", json=body), 409, "dependency_cycle"
        )
    assert (await ok(client.get(f"chief/tasks/{a['id']}")))["depends_on"] == []
    await available(client)
    plan = await propose(client)
    assert planned(plan) == ["A"]
    assert plan["top_outcomes"][0]["components"]["unblocks"] == 1
    assert {d["reason"] for d in plan["deferred"]} == {"Waiting for 1 unfinished task"}
    await ok(client.post(f"chief/tasks/{a['id']}/complete", json={"evidence": "x"}))
    assert planned(await propose(client)) == ["B"]


async def test_split(client):
    before = await add(client, "Before")
    big = await add(
        client, "Big", due_on=DAY, private=True, pinned=True, depends_on=[before["id"]]
    )
    after = await add(client, "After", depends_on=[big["id"]])
    url = f"chief/tasks/{big['id']}/split"
    await fails(client.post(url, json={"titles": ["Only"]}), 422)
    parts = (await ok(client.post(url, json={"titles": ["One", "Two"]})))["items"]
    for p in parts:
        assert (p["due_on"], p["private"], p["depends_on"], p["status"]) == (
            DAY, True, [before["id"]], "inbox",
        )  # fmt: skip
    after = await ok(client.get(f"chief/tasks/{after['id']}"))
    assert after["depends_on"] == sorted(p["id"] for p in parts)
    assert (await ok(client.get(f"chief/tasks/{big['id']}")))["status"] == "dropped"
    await fails(client.post(url, json={"titles": ["One", "Two"]}), 409)


async def test_goals_and_projects(client):
    goal = await ok(
        client.post(
            "chief/goals",
            json={"title": "Learn", "evidence": [{"title": "PR", "ref": "x"}]},
        )
    )
    goal = await edit(client, goal, "goals", impact=1, target_on=DAY)
    assert goal["impact"] == 1 and goal["evidence"][0]["title"] == "PR"
    await fails(
        client.patch(f"chief/goals/{goal['id']}", json={"version": 2, "impact": 4}), 422
    )
    p = await ok(
        client.post("chief/projects", json={"title": "Atlas", "goal_id": goal["id"]})
    )
    dated = await add(client, "Dated", project_id=p["id"], due_on=DAY)
    await add(client, "Undated", project_id=p["id"])
    call = await ok(
        client.post(
            "chief/commitments",
            json=meeting("2027-06-07T05:00Z", "2027-06-07T06:00Z", project_id=p["id"]),
        )
    )
    await fails(
        client.patch(
            f"chief/projects/{p['id']}", json={"version": 1, "status": "paused"}
        ),
        422,
    )
    paused = await ok(
        client.post(
            f"chief/projects/{p['id']}/pause",
            json={"reason": "Exams", "revisit_on": DAY},
        )
    )
    assert paused["status"] == "paused" and paused["open_tasks"] == 2
    assert [c["id"] for c in paused["affected_commitments"]] == [call["id"]]
    assert [t["id"] for t in paused["affected_tasks"]] == [dated["id"]]
    await fails(
        client.post(f"chief/projects/{p['id']}/pause", json={"reason": "x"}), 409
    )
    renamed = await edit(client, paused, "projects", title="Atlas 2")
    assert renamed["status"] == "paused" and renamed["paused_reason"] == "Exams"
    await available(client)
    assert planned(await propose(client)) == []
    assert len((await ok(client.get("chief/commitments")))["items"]) == 1
    resumed = await ok(client.post(f"chief/projects/{p['id']}/resume"))
    assert resumed["status"] == "active" and resumed["paused_reason"] is None
    assert len(planned(await propose(client))) == 2


async def test_commitments(client):
    a = await ok(
        client.post(
            "chief/commitments", json=meeting("2027-06-07T18:00Z", "2027-06-07T19:00Z")
        )
    )
    b = await ok(
        client.post(
            "chief/commitments",
            json=meeting("2027-06-07T18:45Z", "2027-06-07T19:30Z", "Gym"),
        )
    )
    assert a["conflicts"] == [] and [c["title"] for c in b["conflicts"]] == ["Call"]
    b = await edit(client, b, "commitments", start_at="2027-06-07T19:00Z")
    assert b["conflicts"] == []
    for bad in (
        meeting("2027-06-07T19:00Z", "2027-06-07T19:00Z"),
        meeting("2027-06-07T19:00", "2027-06-07T20:00"),
    ):
        await fails(client.post("chief/commitments", json=bad), 422)
    # 18:00Z is 23:30 in Kolkata: the call touches both days, the gym only the next.
    for day, titles in (
        (DAY, ["Call"]),
        ("2027-06-08", ["Call", "Gym"]),
        ("2027-06-09", []),
    ):
        found = await ok(client.get(f"chief/commitments?from={day}&to={day}"))
        assert [c["title"] for c in found["items"]] == titles
    week = await ok(client.get(f"chief/week?start={DAY}"))
    assert [d["committed_minutes"] for d in week["days"][:3]] == [30, 60, 0]
    await ok(client.delete(f"chief/commitments/{b['id']}"), 204)


async def test_time_zone_with_daylight_saving(client):
    await ok(
        client.patch(
            "preferences", json={"version": 1, "time_zone": "America/New_York"}
        )
    )
    await available(client)
    await add(client, "Write")
    for day, hour in (("2027-03-13", 14), ("2027-03-14", 13)):
        plan = await propose(client, day)
        at = datetime.fromisoformat(plan["blocks"][0]["start_at"]).astimezone(UTC)
        assert at.hour == hour  # 09:00 in New York before and after the change.


async def test_plan_decisions(client):
    await available(client, 60)
    t = await add(client, "Write")
    one_ = await propose(client)
    two = await propose(client)
    assert (one_["number"], two["number"]) == (1, 2)
    await fails(client.post(f"chief/plans/{one_['id']}/accept"), 409, "invalid_state")
    await edit(client, t, estimate_minutes=30)
    await fails(client.post(f"chief/plans/{two['id']}/accept"), 409, "plan_stale")
    three = await accept(client, await propose(client))
    four = await propose(client)
    gone = await ok(client.post(f"chief/plans/{four['id']}/discard"))
    assert gone["status"] == "discarded"
    await fails(client.post(f"chief/plans/{three['id']}/discard"), 409, "invalid_state")
    found = await ok(client.get(f"chief/plans?date={DAY}"))
    assert [p["status"] for p in found["items"]] == [
        "discarded",
        "accepted",
        "discarded",
        "discarded",
    ]
    # New commitments, reopened prerequisites and edits of the base plan also count.
    five = await propose(client)
    await ok(
        client.post(
            "chief/commitments", json=meeting("2027-06-07T05:00Z", "2027-06-07T06:00Z")
        )
    )
    await fails(client.post(f"chief/plans/{five['id']}/accept"), 409, "plan_stale")
    six = await propose(client)
    block = three["blocks"][0]
    body = {
        "version": three["version"],
        "blocks": [{"id": block["id"], "locked": True}],
    }
    await ok(client.patch(f"chief/plans/{three['id']}", json=body))
    await fails(client.post(f"chief/plans/{six['id']}/accept"), 409, "plan_stale")


async def test_every_changed_input_makes_a_proposal_stale(client):
    await available(client)
    t = await add(client, "Write")
    day = f"chief/availability/{DAY}"

    async def log():
        body = {"minutes": 30, "on": DAY}
        await ok(client.post(f"chief/tasks/{t['id']}/time", json=body))

    async def zone():
        old = await ok(client.get("preferences"))
        body = {"version": old["version"], "time_zone": "Asia/Dubai"}
        await ok(client.patch("preferences", json=body))

    for change in (
        log,
        lambda: ok(client.put(day, json={"minutes": 30})),
        lambda: ok(client.put(day, json={"minutes": None})),
        lambda: ok(client.delete(day)),
        lambda: available(client, 200),
        lambda: available(client, 200, buffer_percent=10),
        lambda: available(client, 200, buffer_percent=10, day_start="10:00"),
        zone,
    ):
        plan = await propose(client)
        await change()
        await fails(client.post(f"chief/plans/{plan['id']}/accept"), 409, "plan_stale")
    # Time on another day, or the same availability again, changes nothing here.
    plan = await propose(client)
    body = {"minutes": 30, "on": "2027-06-08"}
    await ok(client.post(f"chief/tasks/{t['id']}/time", json=body))
    await ok(client.put("chief/availability/2027-06-08", json={"minutes": 5}))
    await accept(client, plan)
    # The owner named the time for this plan, so the pattern does not matter to it.
    plan = await propose(client, minutes=90)
    await ok(client.put(day, json={"minutes": 5}))
    assert (await accept(client, plan))["capacity_minutes"] == 90


async def test_the_clock_alone_does_not_make_a_proposal_stale(client, monkeypatch):
    await available(client, 480)
    await add(client, "Write")
    plan = await propose(client, str(datetime.now(IST).date()))
    set_clock(monkeypatch, 14)
    assert (await accept(client, plan))["status"] == "accepted"


async def test_edit_plan(client):
    await available(client, 120)
    await ok(
        client.post(
            "chief/commitments", json=meeting("2027-06-07T03:30Z", "2027-06-07T04:00Z")
        )
    )
    await add(client, "Write", 45)
    await add(client, "Read", 45, due_on=DAY)
    plan = await propose(client)
    call, read, write = plan["blocks"]
    assert (call["title"], read["title"], write["title"]) == ("Call", "Read", "Write")
    url = f"chief/plans/{plan['id']}"

    async def change(*blocks, version=1):
        return await client.patch(
            url, json={"version": version, "blocks": list(blocks)}
        )

    for bad in (
        {"id": call["id"], "minutes": 5},
        {"id": call["id"], "locked": False},
        {"id": read["id"], "start_at": "2027-06-08T05:00Z"},
        {"id": read["id"], "minutes": 0},
        {"id": plan["id"]},
    ):
        assert (await change(bad)).status_code == 422
    assert (await change({"id": read["id"]}, {"id": read["id"]})).status_code == 422
    result = await change(
        {"id": read["id"], "start_at": "2027-06-07T03:45Z", "minutes": 75}
    )
    new = result.json()
    assert new["version"] == 2 and new["scheduled_minutes"] == 120
    assert new["overbooked_minutes"] == 30
    assert {c["kind"] for c in new["conflicts"]} == {"block_overlap", "overbooked"}
    assert new["top_outcomes"][0]["minutes"] == 75
    assert (await change({"id": read["id"]})).status_code == 409
    fixed = (
        await change(
            {"id": read["id"], "start_at": read["start_at"], "minutes": 45}, version=2
        )
    ).json()
    assert fixed["conflicts"] == [] and fixed["overbooked_minutes"] == 0


async def test_rough_plan_order(client):
    for title in "ABCD":
        await add(client, title)
    plan = await propose(client)
    assert plan["rough"] and plan["capacity_minutes"] is None
    assert len(plan["blocks"]) == 3 and not any(b["start_at"] for b in plan["blocks"])
    a, b, c = (x["id"] for x in plan["blocks"])
    url = f"chief/plans/{plan['id']}"
    for version, wanted, result in (
        (1, {c: 0}, [c, a, b]),
        (2, {c: 2}, [a, b, c]),
        (3, {a: 1}, [b, a, c]),
        (4, {a: 2, b: 1, c: 0}, [c, b, a]),
    ):
        blocks = [{"id": i, "position": n} for i, n in wanted.items()]
        new = await ok(client.patch(url, json={"version": version, "blocks": blocks}))
        assert [x["id"] for x in new["blocks"]] == result
    assert (await ok(client.get(url)))["blocks"] == new["blocks"]
    assert (await propose(client, minutes=60))["capacity_minutes"] == 60


async def test_replanning_in_the_afternoon(client, monkeypatch):
    today = datetime.now(IST).date()
    await available(client, 480)
    await add(client, "Write", 60)

    async def start(day):
        block = (await propose(client, str(day)))["blocks"][0]
        return datetime.fromisoformat(block["start_at"]).astimezone(IST).hour

    assert await start(today) == 9
    set_clock(monkeypatch, 14)
    assert await start(today) == 14
    assert await start(today + timedelta(days=1)) == 9
    set_clock(monkeypatch, 22)
    late = await propose(client, str(today))
    assert late["blocks"] == [] and "No time left" in late["deferred"][0]["reason"]


async def test_moved_blocks(client):
    await available(client)
    t = await add(client, "Write")
    base = await accept(client, await propose(client))
    await edit(client, t, estimate_minutes=90)
    diff = (await propose(client))["diff"]
    assert diff["base_plan_id"] == base["id"]
    [moved] = diff["moved"]
    assert (moved["from"]["minutes"], moved["to"]["minutes"]) == (60, 90)
    assert moved["task_id"] == t["id"] and not diff["added"] and not diff["removed"]


async def test_week(client):
    await available(client, 60)
    await add(client, "Write", 45, due_on="2027-06-13")
    await accept(client, await propose(client))
    week = await ok(client.get(f"chief/week?start={DAY}"))
    assert len(week["days"]) == 7 and week["days"][0]["scheduled_minutes"] == 45
    assert [len(d["due"]) for d in week["days"]] == [0] * 6 + [1]
    for url in ("chief/week?start=2027-06-08", "chief/week"):
        await fails(client.get(url), 422)
    await fails(client.post("chief/reviews", json={"week_start": "2027-06-08"}), 422)


async def test_review_uses_local_days(client):
    t = await add(client, "Write", due_on=DAY)
    await ok(client.post(f"chief/tasks/{t['id']}/complete", json={"evidence": "x"}))
    for at, met in (("2027-06-07T18:29Z", 1), ("2027-06-07T18:31Z", 0)):
        async with engine.begin() as db:
            await execute(
                db,
                "update chief.tasks set completed_at=:t",
                t=datetime.fromisoformat(at),
            )
            await execute(db, "delete from chief.reviews")
        review = await ok(client.post("chief/reviews", json={"week_start": DAY}))
        assert review["facts"]["commitments_total"] == 1
        assert review["facts"]["commitments_met"] == met


async def test_decisions(client):
    body = {
        "title": "Use Postgres",
        "choice": "Postgres",
        "reversibility": "hard",
        "options": [{"title": "SQLite"}],
    }
    d = await ok(client.post("chief/decisions", json=body))
    assert d["decided_on"] == str(datetime.now(IST).date())
    d = await edit(client, d, "decisions", context="One database")
    url = f"chief/decisions/{d['id']}"
    done = await ok(client.post(url + "/outcome", json={"outcome": "Good"}))
    assert done["outcome_at"] and done["choice"] == "Postgres"
    await fails(client.post(url + "/outcome", json={"outcome": "Bad"}), 409)
    await fails(
        client.patch(url, json={"version": done["version"], "choice": "SQLite"}), 409
    )


async def test_handoff_to_task(client):
    waiting, _ = await handoff(client, decision=None)
    assert (await ok(client.get("chief/today")))["pending_handoffs"] == 1
    body = {"title": "Follow up", "finish_condition": "Reply sent", "due_on": DAY}
    await fails(client.post(f"chief/handoffs/{waiting['id']}/task", json=body), 409)
    other, _ = await handoff(client, to="forge")
    await fails(client.post(f"chief/handoffs/{other['id']}/task", json=body), 409)
    no, _ = await handoff(client, decision="reject")
    await fails(client.post(f"chief/handoffs/{no['id']}/task", json=body), 409)
    h, a = await handoff(client)
    url = f"chief/handoffs/{h['id']}/task"
    t = await ok(client.post(url, json=body))
    assert (await ok(client.post(url, json=body | {"title": "Again"}))) == t
    assert t["status"] == "open" and t["source"]["external_id"] == h["id"]
    board = {c["id"]: c for c in (await ok(client.get("chief/handoffs")))["items"]}
    assert len(board) == 4 and board[h["id"]]["task_id"] == t["id"]
    assert board[h["id"]]["title"] == 'Share "Application" with HELM'
    assert board[waiting["id"]]["href"] == "/approvals"
    [follow] = (await ok(client.get("chief/today")))["follow_ups"]
    assert follow == {
        "title": "Follow up",
        "due_on": DAY,
        "href": f"/artifacts/{a['id']}",
        "agent": "vector",
    }
    # Completing may name an artifact HELM was given, and no other.
    async with engine.begin() as db:
        private = await artifact(db, "forge", "note", "Not shared", "x", None)
    done = f"chief/tasks/{t['id']}/complete"
    await fails(
        client.post(done, json={"evidence": "x", "artifact_id": str(private["id"])}),
        403,
    )
    await ok(client.post(done, json={"evidence": "Reply", "artifact_id": str(a["id"])}))
    assert (await ok(client.get("chief/today")))["follow_ups"] == []


async def test_stale_career_update(client):
    await available(client)
    h, _ = await handoff(client)
    body = {"title": "Follow up", "finish_condition": "Reply sent"}
    await ok(client.post(f"chief/handoffs/{h['id']}/task", json=body))
    soon = datetime.now(IST).date() + timedelta(days=10)
    assert (await propose(client, str(soon)))["conflicts"] == []
    plan = await propose(client, str(soon + timedelta(days=10)))
    assert [c["kind"] for c in plan["conflicts"]] == ["stale_source"]


async def test_private_records_stay_private(client):
    """Titles of private records reach the owner's own pages and nothing else."""
    await available(client)
    today = str(datetime.now(IST).date())
    noon = datetime.fromisoformat(today + "T12:00+05:30")
    secret = await add(
        client, f"{SECRET} task", private=True, pinned=True, due_on=today, notes=SECRET
    )
    late = await add(client, f"{SECRET} big", 600, private=True, due_on=today)
    public = await add(client, "Public task", depends_on=[], due_on=today)
    goal = await ok(client.post("chief/goals", json={"title": "Goal"}))
    shown = await edit(client, public, goal_id=goal["id"])
    for title, start in (("one", 0), ("two", 10)):
        at = noon + timedelta(minutes=start)
        body = meeting(
            at.isoformat(),
            (at + timedelta(minutes=30)).isoformat(),
            f"{SECRET} {title}",
            private=True,
            note=SECRET,
        )
        await ok(client.post("chief/commitments", json=body))
    plan = await propose(client, today)
    assert SECRET in str(plan["blocks"]) and SECRET in str(plan["conflicts"])
    await accept(client, plan)
    waits = await add(client, "Waits", depends_on=[secret["id"], shown["id"]])
    done = await add(client, f"{SECRET} done", private=True, goal_id=goal["id"])
    await ok(
        client.post(f"chief/tasks/{done['id']}/complete", json={"evidence": SECRET})
    )
    monday = date.fromisoformat(today) - timedelta(
        days=date.fromisoformat(today).weekday()
    )
    review = await ok(client.post("chief/reviews", json={"week_start": str(monday)}))
    assert SECRET in str(review["facts"])
    await edit(client, secret, private=False)
    await edit(
        client, await ok(client.get(f"chief/tasks/{secret['id']}")), private=True
    )
    await ok(client.delete(f"chief/tasks/{late['id']}"), 204)

    async with engine.begin() as db:
        seen = [
            await context.read_plan(plan["id"], db),
            await context.read_review(review["id"], db),
            await context.read_goal(goal["id"], db),
            await context.read_task(waits["id"], db),
        ]
        assert seen[-1]["depends_on"] == [shown_id(shown)]
        manifest = await one(db, "select manifest from core.agents where slug='helm'")
        for name in PLUGIN.tools:
            request = ToolRequest(tool=name, query="")
            seen.append(await tool_call(db, "helm", manifest["manifest"], request))
        for name, id in (("read_tasks", secret["id"]), ("read_tasks", done["id"])):
            with pytest.raises(HTTPException) as error:
                await PLUGIN.tools[name][1](id, db)
            assert error.value.status_code == 403
        assert PLUGIN.next_actions is not None
        seen.append(await PLUGIN.next_actions(db))
        seen.append(await rows(db, "select summary from core.activity"))
        seen.append(await rows(db, "select title from core.artifacts"))
    assert "Public task" in str(seen)
    assert SECRET not in str(seen)
    assert SECRET not in (await client.get(f"search?q={SECRET}")).text


def shown_id(task):
    from uuid import UUID

    return UUID(task["id"])


async def test_chat_with_the_mock_provider(client):
    task = await add(client, "Write")
    secret = await add(client, SECRET, private=True)
    session = await ok(client.post("agents/helm/sessions"))
    url = f"sessions/{session['id']}/messages"
    body = {"content": "What next?", "context": {"kind": "task", "id": secret["id"]}}
    await fails(client.post(url, json=body), 403)
    body["context"] = {"kind": "job", "id": task["id"]}
    await fails(client.post(url, json=body), 403)
    async with engine.begin() as db:
        await execute(db, "update core.model_profiles set provider='mock',model='mock'")
    body["context"] = {"kind": "task", "id": task["id"]}
    turn = await ok(client.post(url, json=body), 202)
    async with engine.begin() as db:
        job = await claim(db)
    await process(job)
    run = await ok(client.get(f"runs/{turn['run']['id']}"))
    assert run["status"] == "succeeded" and run["is_mock"]


async def test_home_actions(client):
    async def titles():
        found = (await ok(client.get("home")))["next_actions"]
        return [a["title"] for a in found if a["agent"] == "helm"]

    assert await titles() == ["Set up your week"]
    await available(client)
    assert await titles() == []
    yesterday = datetime.now(IST).date() - timedelta(days=1)
    await add(client, "Write", due_on=str(yesterday))
    assert await titles() == ["Check deadlines", "Plan today"]
    view = await ok(client.get("chief/today"))
    assert [t["title"] for t in view["overdue"]] == ["Write"] and not view["due_today"]


async def test_sign_in_is_required(client):
    client.headers.pop("authorization")
    for url in ("chief/today", "chief/tasks", "chief/handoffs"):
        await fails(client.get(url), 401)


BROKEN_ROWS = [
    "insert into chief.tasks(title,status) values('x','open')",
    "insert into chief.tasks(title,status) values('x','later')",
    "insert into chief.tasks(title,status) values('x','done')",
    "insert into chief.tasks(title,estimate_minutes) values('x',0)",
    "insert into chief.tasks(title) values(' ')",
    "insert into chief.tasks(title,source_agent) values('x','vector')",
    "insert into chief.goals(title,impact) values('x',4)",
    "insert into chief.projects(title,status) values('x','paused')",
    "insert into chief.availability(buffer_percent) values(51)",
    "insert into chief.reviews(week_start,facts) values('2027-06-08','{}')",
    "insert into chief.commitments(title,start_at,end_at) values('x',now(),now())",
]


async def test_database_constraints(client):
    for sql in BROKEN_ROWS:
        with pytest.raises(IntegrityError):
            async with engine.begin() as db:
                await execute(db, sql)


async def test_demo_week_is_labelled_and_removable(client):
    mine = await add(client, "Mine")
    for _ in range(2):
        async with engine.begin() as db:
            await demo.seed_demo(db)
    found = (await ok(client.get("chief/tasks")))["items"]
    assert sum(t["is_demo"] for t in found) == 4 and len(found) == 5
    assert all(t["title"].startswith("Demo: ") for t in found if t["is_demo"])
    assert (await ok(client.get("chief/today")))["first_run"]
    await available(client)
    await propose(client)
    async with engine.begin() as db:
        await demo.clear_demo(db)
    assert [t["id"] for t in (await ok(client.get("chief/tasks")))["items"]] == [
        mine["id"]
    ]
    assert (await ok(client.get("chief/goals")))["items"] == []


async def test_lists_do_not_query_per_row(client):
    """The number of statements is the same for one record and for many."""
    from sqlalchemy import event

    count = 0

    def tick(*_):
        nonlocal count
        count += 1

    await available(client, 60)
    urls = [
        "chief/tasks",
        "chief/plans",
        "chief/handoffs",
        "chief/projects",
        f"chief/week?start={DAY}",
    ]
    totals: list[list[int]] = []
    for _ in range(2):
        for i in range(3 if totals else 1):
            await add(client, f"T{i}", due_on=DAY)
            await ok(client.post("chief/projects", json={"title": f"P{i}"}))
            await propose(client)
            await handoff(client)
        event.listen(engine.sync_engine, "before_cursor_execute", tick)
        seen = []
        for url in urls:
            count = 0
            await ok(client.get(url))
            seen.append(count)
        event.remove(engine.sync_engine, "before_cursor_execute", tick)
        totals.append(seen)
    assert totals[0] == totals[1]


async def test_requests_at_the_same_moment(client):
    await available(client)
    await add(client, "Write")
    plans = await asyncio.gather(*(propose(client) for _ in range(4)))
    assert sorted(p["number"] for p in plans) == [1, 2, 3, 4]
    found = (await ok(client.get(f"chief/plans?date={DAY}")))["items"]
    assert [p["status"] for p in found] == ["proposed"] + ["discarded"] * 3
    replies = await asyncio.gather(
        *(client.post(f"chief/plans/{found[0]['id']}/accept") for _ in range(3))
    )
    assert sorted(r.status_code for r in replies) == [200, 409, 409]
    h, _ = await handoff(client)
    body = {"title": "Follow up", "finish_condition": "Sent"}
    made = await asyncio.gather(
        *(
            ok(client.post(f"chief/handoffs/{h['id']}/task", json=body))
            for _ in range(4)
        )
    )
    assert len({t["id"] for t in made}) == 1
    # Two edits that would only together make a cycle: exactly one may win.
    a, b = await add(client, "A"), await add(client, "B")
    replies = await asyncio.gather(
        *(
            client.patch(
                f"chief/tasks/{x['id']}", json={"version": 1, "depends_on": [y["id"]]}
            )
            for x, y in ((a, b), (b, a))
        )
    )
    assert sorted(r.status_code for r in replies) == [200, 409]


async def test_five_hundred_tasks(client):
    await available(client)
    async with engine.begin() as db:
        await execute(
            db,
            """insert into chief.tasks(title,status,finish_condition,estimate_minutes)
      select 'Task '||n,'open','Done',15 from generate_series(1,500) n""",
        )
    for call in (
        lambda: propose(client),
        lambda: ok(client.get("chief/tasks?limit=500")),
        lambda: ok(client.get("chief/today")),
    ):
        spent = []
        for _ in range(3):
            began = time.perf_counter()
            await call()
            spent.append(time.perf_counter() - began)
        print(f"{min(spent) * 1000:.0f} ms")
        assert min(spent) < 1


async def test_an_evening_hour_from_now(client, monkeypatch):
    today = datetime.now(IST).date()
    url = "chief/plans/propose"
    week = await ok(client.get("chief/availability"))
    body = {k: week[k] for k in ("version", "weekly_minutes", "buffer_percent")}
    body["weekly_minutes"] = dict.fromkeys(body["weekly_minutes"], 120)
    await ok(client.put("chief/availability", json=body | {"day_start": "09:00"}))
    t = await ok(
        client.post("chief/tasks", json={"title": "Read", "estimate_minutes": 45})
    )
    await edit(client, t, status="open", finish_condition="Read once")
    set_clock(monkeypatch, 18)
    assert planned(await propose(client, str(today))) == []
    plan = await propose(client, str(today), minutes=60, from_now=True)
    assert planned(plan) == ["Read"] and not plan["overbooked_minutes"]
    first = datetime.fromisoformat(plan["blocks"][0]["start_at"]).astimezone(IST)
    assert (first.hour, first.minute) == (18, 0)
    plan = await accept(client, plan)
    # Moving the block keeps the plan sound.
    move = {"id": plan["blocks"][0]["id"], "start_at": str(first + timedelta(hours=1))}
    plan = await ok(
        client.patch(
            f"chief/plans/{plan['id']}",
            json={"version": plan["version"], "blocks": [move]},
        )
    )
    assert plan["overbooked_minutes"] == 0
    for wrong in (
        {"date": str(today), "from_now": True},
        {"date": str(today), "from_now": True, "minutes": 0},
        {"date": str(today + timedelta(days=1)), "from_now": True, "minutes": 60},
    ):
        await fails(client.post(url, json=wrong), 422)


@pytest.mark.parametrize(
    ("instant", "minutes", "count", "zone"),
    [
        ("2027-06-07T03:30:00+00:00", 60, 1, "Asia/Kolkata"),
        ("2027-06-07T03:30:00+00:00", 0, 0, "Asia/Kolkata"),
        ("2027-06-07T04:30:00+00:00", 60, 0, "Asia/Kolkata"),
        ("2027-06-07T18:45:00+00:00", 60, 1, "Asia/Kolkata"),
        ("2027-06-07T16:15:00+00:00", 60, 1, "America/Los_Angeles"),
    ],
)
async def test_home_working_window(client, monkeypatch, instant, minutes, count, zone):
    moment = datetime.fromisoformat(instant)
    monkeypatch.setattr(store, "now", lambda: moment)
    await ok(client.patch("preferences", json={"version": 1, "time_zone": zone}))
    await available(client, 0)
    day = moment.astimezone(ZoneInfo(zone)).date()
    await ok(client.put(f"chief/availability/{day}", json={"minutes": minutes}))
    await add(client, "One synthetic task")

    async def plans():
        return [
            a["detail"]
            for a in (await ok(client.get("home")))["next_actions"]
            if a["title"] == "Plan today"
        ]

    assert await plans() == (["1 open task to choose from"] if count else [])
    await add(client, "Another synthetic task")
    assert await plans() == (["2 open tasks to choose from"] if count else [])
