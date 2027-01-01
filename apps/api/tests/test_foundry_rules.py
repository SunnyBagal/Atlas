"""Synthetic deterministic rule checks."""

from uuid import uuid4

from atlas.agents.foundry import rules
from atlas.agents.foundry.models import BuildBriefData, BuildDiagram


def task(priority=2, estimate=4):
    return {
        "id": uuid4(),
        "title": "Later",
        "priority": priority,
        "status": "ready",
        "estimate": {"high_hours": estimate} if estimate else None,
        "depends_on": [],
        "blocked": False,
        "criteria": [],
    }


def test_questions_conflicts():
    questions, _ = rules.brief_review(BuildBriefData())
    assert [q.field for q in questions] == ["problem", "audience", "measure"]
    b = BuildBriefData(
        must=["Cloud sync!"], non_goals=["cloud SYNC"], privacy="offline-only"
    )
    assert {x.kind for x in rules.brief_review(b)[1]} == {"privacy", "overlap"}


def test_capacity_unknown_and_impossible():
    t = [task(2, 7), task(3, None)]
    assert rules.milestone(t, None)["fits"] == "unknown"
    assert rules.milestone(t, 8)["fits"] == "unknown"
    assert rules.milestone(t, 2)["gap_hours"] == 5
    assert rules.milestone(t, 2)["fits"] == "no"
    t[1]["status"] = "cut"
    assert rules.milestone(t, 7)["fits"] == "yes"


def test_scope_protects_prerequisites():
    base, extra, done = task(3), task(2), task()
    done["status"] = "done"
    base["title"] = "Essential"
    extra["depends_on"] = [base["id"]]
    items = [base, extra, done]
    p = rules.reduce_scope(items, 4, ["Essential"], ["Later"])
    assert [c.item_id for c in p.cuts] == [extra["id"]]
    assert p.hours_after == 4 and extra["status"] == "ready"
    assert rules.reduce_scope(items, 0, ["Essential"], []).cuts[-1].must
    assert rules.cycle({extra["id"]: [base["id"]], base["id"]: [extra["id"]]})


def test_no_false_ready_and_unsupported_sdk():
    t = task() | {
        "detail": "use an unverified SDK with me@example.org",
        "status": "done",
    }
    result = rules.prompt(t, BuildBriefData().model_dump(), [], [], None)
    assert "me@example" not in result["markdown"] and "SDK" in result["markdown"]
    assert "missing" in result["markdown"]
    assert not rules.release_state([t], [])["ready"]
    assert not rules.release_state([], [])["ready"]


def test_trust_warnings():
    ids = [uuid4() for _ in range(3)]
    nodes = [
        {"id": id, "kind": "service", "trust": trust, "name": str(i), "x": 0, "y": 0}
        for i, (id, trust) in enumerate(
            zip(ids, ["app", "outside", "owner"], strict=True)
        )
    ]
    d = BuildDiagram.model_validate(
        {
            "version": 0,
            "nodes": nodes,
            "edges": [{"id": uuid4(), "from": ids[0], "to": ids[1]}],
        }
    )
    text, warnings = rules.diagram_text(d)
    assert len(warnings) == 2 and "0 → 1" in text


def test_never_propose_cut_of_done_dependency():
    prerequisite, completed = task(3), task()
    completed.update(status="done", depends_on=[prerequisite["id"]])
    proposal = rules.reduce_scope([completed, prerequisite], 0, [], [])
    assert not proposal.cuts
    assert proposal.keeps[0].item_id == prerequisite["id"]


def test_missing_estimates_do_not_justify_cuts():
    core, login, nice, extra = task(1, 4), task(1, None), task(2, 2), task(3, 1)
    tasks = [core, login, nice, extra]
    for t, name in zip(tasks, ["Core", "Login", "Nice", "Extra"], strict=True):
        t["title"] = name
    fit = rules.reduce_scope(tasks, 10, [], [])
    assert not fit.cuts and fit.hours_after is None
    assert any(k.item_id == login["id"] and "estimate" in k.reason for k in fit.keeps)
    tight = rules.reduce_scope(tasks, 4, [], [])
    assert [c.item_id for c in tight.cuts] == [extra["id"], nice["id"]]
    assert tight.hours_after is None
    impossible = rules.reduce_scope(tasks, 3, [], [])
    assert [c.item_id for c in impossible.cuts if c.must] == [core["id"]]
    assert impossible.hours_after is None
    core["depends_on"] = [nice["id"]]
    assert not any(c.must for c in rules.reduce_scope(tasks, 4, [], []).cuts)


def test_blockers_name_the_work():
    item = task() | {"title": "Import the list"}
    assert (
        '"Import the list" is still open.'
        in rules.release_state([item], [])["blockers"]
    )
