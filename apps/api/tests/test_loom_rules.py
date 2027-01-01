"""LOOM rules against slow, independent oracles."""

import random
from itertools import permutations

import pytest
from pydantic import ValidationError

from atlas.agents.loom import graph, setup, trace
from atlas.agents.loom.models import (
    ArchitectCompare,
    ArchitectFault,
    ArchitectGraph,
    ArchitectNode,
    ArchitectSpan,
)

P = [{"name": "x", "type": "text"}]


def node(id, type="step", **more):
    base = {"id": id, "name": id.upper(), "type": type, "inputs": P, "outputs": P}
    if type == "start":
        base["inputs"] = []
    if type == "stop":
        base["outputs"] = []
    if type in ("model", "tool"):
        base |= {"max_calls": 1, "timeout_s": 10}
    if type == "tool":
        base["tool"] = "read_memory"
    return base | more


def edge(id, a, b, out="x", into="x"):
    return {"id": id, "from": {"node": a, "port": out}, "to": {"node": b, "port": into}}


def plan(nodes, edges, max_calls=10, **more):
    return ArchitectGraph.model_validate(
        {"nodes": nodes, "edges": edges, "max_calls": max_calls} | more
    )


def check(nodes, edges, **more):
    return graph.validate(plan(nodes, edges, **more), {"read_memory"}, {"lens"})


def codes(v):
    return [(i.code, i.node_ids, i.edge_ids) for i in v.issues]


LINE = [node("a", "start"), node("m", "model"), node("z", "stop")]
WIRES = [edge("1", "a", "m"), edge("2", "m", "z")]


def test_a_sound_plan_is_valid():
    v = check(LINE, WIRES)
    assert (v.valid, v.issues, v.order, v.calls.most) == (True, [], ["a", "m", "z"], 1)


def test_order_takes_the_smallest_free_id():
    v = check(
        [node("s", "start"), node("c"), node("b"), node("z", "stop")],
        [
            edge("1", "s", "c"),
            edge("2", "s", "b"),
            edge("3", "c", "z"),
            edge("4", "b", "z"),
        ],
    )
    assert v.valid and v.order == ["s", "b", "c", "z"]


def test_a_cycle_names_exactly_its_edges():
    nodes = [node("a", "start"), node("b"), node("c"), node("d"), node("z", "stop")]
    edges = [
        edge("in", "a", "b"),
        edge("bc", "b", "c"),
        edge("cb", "c", "b"),
        edge("out", "c", "d"),
        edge("end", "d", "z"),
    ]
    v = check(nodes, edges)
    assert codes(v) == [("cycle", ["b", "c"], ["bc", "cb"])]
    assert v.order is None and not v.valid


def test_two_cycles_are_two_issues_and_a_loop_on_itself_counts():
    nodes = [node("a", "start"), node("b"), node("c"), node("z", "stop")]
    edges = [
        edge("1", "a", "b"),
        edge("2", "b", "b"),
        edge("3", "b", "c"),
        edge("4", "c", "c"),
        edge("5", "c", "z"),
    ]
    assert codes(check(nodes, edges)) == [
        ("cycle", ["b"], ["2"]),
        ("cycle", ["c"], ["4"]),
    ]


@pytest.mark.parametrize(
    ("nodes", "edges", "more", "expected"),
    [
        ([*LINE, node("m", "model")], WIRES, {}, ("duplicate_id", ["m"], [])),
        (LINE, [*WIRES, edge("2", "m", "z")], {}, ("duplicate_id", [], ["2"])),
        (LINE, [*WIRES, edge("3", "m", "gone")], {}, ("missing_reference", [], ["3"])),
        (
            LINE,
            [*WIRES, edge("3", "m", "z", "other")],
            {},
            ("missing_reference", ["m"], ["3"]),
        ),
        (
            LINE,
            [*WIRES, edge("3", "m", "z", into="other")],
            {},
            ("missing_reference", ["z"], ["3"]),
        ),
        (
            [*LINE, node("q", inputs=[])],
            [*WIRES, edge("3", "q", "z")],
            {},
            ("unreachable", ["q"], []),
        ),
        (
            [*LINE, node("q")],
            [*WIRES, edge("3", "a", "q")],
            {},
            ("dead_end", ["q"], []),
        ),
        (
            [LINE[0], node("m", "model", timeout_s=None), LINE[2]],
            WIRES,
            {},
            ("no_limit", ["m"], []),
        ),
        (
            [LINE[0], node("m", "model", max_calls=0), LINE[2]],
            WIRES,
            {},
            ("no_limit", ["m"], []),
        ),
        (LINE, WIRES, {"max_calls": 0}, ("no_limit", [], [])),
        (
            [LINE[0], node("m", "model", max_calls=2, retries=2), LINE[2]],
            WIRES,
            {"max_calls": 5},
            ("too_many_calls", ["m"], []),
        ),
        (
            [LINE[0], node("m", "tool", tool="delete_all"), LINE[2]],
            WIRES,
            {},
            ("unknown_tool", ["m"], []),
        ),
        (
            [LINE[0], node("m", "tool", tool=None), LINE[2]],
            WIRES,
            {},
            ("unknown_tool", ["m"], []),
        ),
        (
            [LINE[0], node("m", "handoff", destination="signal"), LINE[2]],
            WIRES,
            {},
            ("unauthorized_destination", ["m"], []),
        ),
        (
            [LINE[0], node("m", "handoff"), LINE[2]],
            WIRES,
            {},
            ("unauthorized_destination", ["m"], []),
        ),
    ],
)
def test_each_fault_has_its_own_code(nodes, edges, more, expected):
    assert codes(check(nodes, edges, **more)) == [expected]


def test_types_must_be_the_same():
    other = [{"name": "x", "type": "number"}]
    v = check([LINE[0], node("m", "model", inputs=other), LINE[2]], WIRES)
    assert codes(v) == [("type_mismatch", ["a", "m"], ["1"])]


def test_an_empty_plan_and_a_plan_without_ends():
    assert [i.code for i in check([], [], max_calls=1).issues] == [
        "no_start",
        "no_stop",
    ]
    assert [i.code for i in check([node("b", inputs=[])], []).issues] == [
        "no_start",
        "no_stop",
    ]


def test_limits_of_size_and_ports():
    for nodes in ([node(f"n{i}") for i in range(201)], [node("a", inputs=[*P, *P])]):
        with pytest.raises(ValidationError):
            plan(nodes, [])


def test_random_plans_agree_with_an_oracle():
    rng = random.Random(7)
    for _ in range(300):
        ids = [f"n{i}" for i in range(rng.randint(2, 6))]
        pairs = [(rng.choice(ids), rng.choice(ids)) for _ in range(rng.randint(0, 9))]
        nodes = [
            node(
                i,
                "start" if i == ids[0] else "stop" if i == ids[-1] else "step",
                inputs=P,
                outputs=P,
            )
            for i in ids
        ]
        edges = [edge(f"e{k}", a, b) for k, (a, b) in enumerate(pairs)]
        v = check(nodes, edges)
        # Walks of up to len(ids) steps find every path and every way back.
        step = {(a, b) for a, b in pairs}
        far = set(step)
        for _ in ids:
            far |= {(a, d) for a, b in far for c, d in step if b == c}
        rings = {
            e.id
            for e in plan(nodes, edges).edges
            if (e.to.node, e.source.node) in far or e.source.node == e.to.node
        }
        assert {x for i in v.issues if i.code == "cycle" for x in i.edge_ids} == rings
        assert {i.node_ids[0] for i in v.issues if i.code == "unreachable"} == {
            i for i in ids[1:] if (ids[0], i) not in far
        }
        good = [
            p
            for p in permutations(ids)
            if all(p.index(a) < p.index(b) for a, b in pairs)
        ]
        assert v.order == (list(min(good)) if good else None)
        rng.shuffle(nodes)
        rng.shuffle(edges)
        assert check(nodes, edges) == v


def test_the_largest_plan_is_quick():
    import time

    ids = [f"n{i:03}" for i in range(200)]
    nodes = [
        node(i, "start" if i == ids[0] else "stop" if i == ids[-1] else "step")
        for i in ids
    ]
    edges = [edge(f"e{i}", ids[i % 199], ids[i % 199 + 1]) for i in range(599)] + [
        edge("back", ids[198], ids[1])
    ]
    began = time.perf_counter()
    v = check(nodes, edges)
    assert time.perf_counter() - began < 2
    assert [i.code for i in v.issues if i.code == "cycle"] == ["cycle"]


def run(nodes, edges, faults=(), max_calls=10):
    g = plan(nodes, edges, max_calls)
    v = graph.validate(g, {"read_memory"}, {"lens"})
    assert v.order
    return graph.simulate(
        g, v.order, [ArchitectFault.model_validate(f) for f in faults]
    )


def test_retries_recover_or_end():
    nodes = [LINE[0], node("m", "model", retries=2), LINE[2]]
    ok = run(nodes, WIRES, [{"node": "m", "kind": "error", "times": 2}])
    assert ok["outcome"] == "finished" and ok["calls"] == 3
    assert [s.state for s in ok["spans"] if s.kind == "model"] == [
        "failed",
        "failed",
        "done",
    ]
    bad = run(nodes, WIRES, [{"node": "m", "kind": "timeout", "times": 10}])
    assert bad["outcome"] == "failed" and bad["calls"] == 3
    assert "after 3 attempts" in bad["text"]
    assert bad["spans"][-1].end_ms == 30_000
    assert all(s.simulated for s in bad["spans"])
    assert (
        run(nodes, WIRES, [{"node": "m", "kind": "error", "times": 9}], 2)["outcome"]
        == "limit"
    )


def span(id, a, b, kind="model", parent=None, label=None):
    return ArchitectSpan(
        id=id,
        parent=parent,
        label=label or id,
        kind=kind,
        start_ms=a,
        end_ms=b,
        state="done",
    )


def test_removing_a_fast_step_saves_at_most_two_percent():
    spans = [span("m", 0, 9800), span("p", 9800, 10000, "local")]
    w = trace.what_if(spans, 10_000, ["p"])
    assert (w.wall_ms, w.saved_ms, w.saved_percent) == (9800, 200, 2.0)
    assert "at most 0.2 s less of 10.0 s, which is 2%" in w.text
    assert "does not justify a rewrite" in w.text
    assert "rewrite" not in trace.what_if(spans, 10_000, ["m"]).text


def test_parallel_time_counts_once():
    spans = [span("a", 0, 60), span("b", 20, 80), span("t", 50, 100, "tool")]
    assert trace.by_kind(spans, 120) == {
        "model": 80,
        "tool": 20,
        "local": 0,
        "queue": 0,
        "unknown": 20,
    }
    assert trace.overlaps(spans)
    assert trace.what_if(spans, 120, ["a"]).saved_ms == 20
    assert trace.what_if(spans, 120, ["a", "b"]).saved_ms == 50
    inside = [span("a", 0, 100), span("b", 10, 20)]
    w = trace.what_if(inside, 100, ["b"])
    assert w.saved_ms == 0 and "saves no time" in w.text


def test_a_parent_does_not_hide_its_children():
    spans = [span("p", 0, 100, "local"), span("m", 20, 70, parent="p")]
    assert not trace.overlaps(spans)
    assert trace.by_kind(spans, 100)["model"] == 50
    assert trace.what_if(spans, 100, ["m"]).saved_ms == 50
    assert trace.what_if(spans, 100, ["p"]).saved_ms == 100


def test_unmeasured_time_is_shown_and_an_open_span_has_no_length():
    lost = ArchitectSpan(
        id="x", label="x", kind="model", start_ms=30, end_ms=None, state="lost"
    )
    spans = trace.with_gaps([span("q", 0, 10, "queue"), lost], 50)
    assert [(s.id, s.start_ms, s.end_ms) for s in spans] == [
        ("q", 0, 10),
        ("gap-1", 10, 50),
        ("x", 30, None),
    ]
    assert trace.by_kind(spans, 50) == {
        "model": 0,
        "tool": 0,
        "local": 0,
        "queue": 10,
        "unknown": 40,
    }
    assert trace.by_kind(spans, None) == dict.fromkeys(
        ("model", "tool", "local", "queue", "unknown")
    )
    assert trace.critical_path(spans, None) == []


def test_critical_path_follows_the_step_that_everything_waited_for():
    spans = [
        span("q", 0, 10, "queue"),
        span("long", 10, 90),
        span("short", 10, 30),
        span("end", 90, 100, "local"),
    ]
    assert trace.critical_path(spans, 100) == ["q", "long", "end"]
    assert trace.critical_path([span("a", 0, 10), span("b", 40, 50)], 60) == ["a", "b"]


def test_random_traces_add_up_to_the_wall_time():
    rng = random.Random(3)
    for _ in range(300):
        wall = rng.randint(1, 60)
        spans = []
        for i in range(rng.randint(0, 6)):
            a = rng.randint(0, wall)
            spans.append(
                span(f"s{i}", a, rng.randint(a, wall), rng.choice(trace.KINDS))
            )
        # Millisecond by millisecond, which is slow and obvious.
        at = [[s for s in spans if s.start_ms <= t < s.end_ms] for t in range(wall)]
        kinds = trace.by_kind(spans, wall)
        assert sum(kinds.values()) == wall
        assert kinds["unknown"] == sum(not x for x in at)
        assert kinds["model"] == sum(any(s.kind == "model" for s in x) for x in at)
        gone = {s.id for s in spans if rng.random() < 0.5}
        assert trace.what_if(spans, wall, gone).saved_ms == sum(
            bool(x) and all(s.id in gone for s in x) for x in at
        )
        assert (
            sum(
                s.end_ms - s.start_ms
                for s in trace.with_gaps(spans, wall)
                if s.kind == "unknown"
            )
            == kinds["unknown"]
        )
        path = trace.critical_path(spans, wall)
        assert len(path) == len(set(path))
        # Nothing else covers a moment that the path leaves out.
        chosen = [s for s in spans if s.id in path]
        assert all(not x or any(s in chosen for s in x) for x in at)


SETUP = {
    "prompt": "One\nTwo\nThree",
    "model_profile": "balanced",
    "budget": {"max_calls": 4, "max_tokens": 8192, "timeout_s": 120},
    "tools": ["a", "b"],
}


def test_the_hash_covers_everything_that_acts_and_nothing_else():
    first = setup.fingerprint("signal", SETUP)
    assert first == setup.fingerprint(
        "signal", SETUP | {"tools": ["b", "a"], "note": "x"}
    )
    changed = [
        setup.fingerprint("lens", SETUP),
        *(
            setup.fingerprint("signal", SETUP | c)
            for c in (
                {"prompt": "One"},
                {"model_profile": "fast"},
                {"tools": ["a"]},
                {"budget": SETUP["budget"] | {"timeout_s": 121}},
            )
        ),
    ]
    assert len({first, *changed}) == 6


def test_the_diff_rebuilds_both_texts():
    rng = random.Random(5)
    for _ in range(200):
        a, b = (
            "".join(
                rng.choice(["x\n", "y\n", "\n", "z"]) for _ in range(rng.randint(0, 9))
            )
            for _ in range(2)
        )
        pieces = setup.prompt_diff(a, b)
        assert "".join(p.text for p in pieces if p.kind != "new") == a
        assert "".join(p.text for p in pieces if p.kind != "old") == b
    assert [p.kind for p in setup.prompt_diff("a\nb\nc", "a\nx\nc")] == [
        "same",
        "old",
        "new",
        "same",
    ]


def test_changes_of_permission_and_budget():
    assert [
        (c["kind"], c["tool"]) for c in setup.permission_changes(["a", "b"], ["b", "c"])
    ] == [("added", "c"), ("removed", "a")]
    assert setup.budget_change(SETUP["budget"], SETUP["budget"] | {"max_calls": 2}) == [
        {"field": "max_calls", "old": 4, "new": 2}
    ]


def options(*kinds):
    return [
        {"kind": k, "model_calls": 0 if k == "function" else 1, "steps": 1}
        for k in kinds
    ]


def test_the_simplest_option_that_is_enough_wins():
    def best(needs, *kinds):
        return graph.compare(
            ArchitectCompare.model_validate(
                {"task": {"needs": needs}, "options": options(*kinds)}
            )
        )

    all_kinds = ("workflow", "assistant", "prompt", "function")
    assert best(["fixed_rules"], *all_kinds).simplest == "function"
    assert best(["language"], *all_kinds).simplest == "prompt"
    assert best(["tools", "fixed_rules"], *all_kinds).simplest == "assistant"
    assert best(["several_steps"], *all_kinds).simplest == "workflow"
    nothing = best(["tools"], "prompt", "function")
    assert nothing.simplest is None and nothing.rows[0].missing == ["tools"]
    assert [r.cost_usd for r in nothing.rows] == [0, None]


def test_a_node_cannot_ask_for_endless_retries():
    with pytest.raises(ValidationError):
        ArchitectNode.model_validate(node("m", "model", retries=6))
