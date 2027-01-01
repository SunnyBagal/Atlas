"""Rules for a workflow plan. Pure functions, no I/O and a stable order everywhere."""

from collections import defaultdict
from collections.abc import Collection, Mapping
from heapq import heapify, heappop, heappush

from .models import (
    ArchitectCalls,
    ArchitectCompare,
    ArchitectComparison,
    ArchitectFault,
    ArchitectGraph,
    ArchitectIssue,
    ArchitectNode,
    ArchitectRow,
    ArchitectSpan,
    ArchitectValidation,
    Kind,
    Need,
)

CODES = (
    "duplicate_id",
    "missing_reference",
    "type_mismatch",
    "no_start",
    "no_stop",
    "unreachable",
    "dead_end",
    "cycle",
    "no_limit",
    "too_many_calls",
    "unknown_tool",
    "unauthorized_destination",
)
CALLING = ("model", "tool")


def reach(starts: Collection[str], links: Mapping[str, set[str]]) -> set[str]:
    """Every node that can be reached in one step or more, or is a start."""
    seen, todo = set(starts), list(starts)
    while todo:
        for other in links.get(todo.pop(), ()):
            if other not in seen:
                seen.add(other)
                todo.append(other)
    return seen


def beyond(start: str, links: Mapping[str, set[str]]) -> set[str]:
    """Like reach, but the start counts only when a path leads back to it."""
    return reach(links.get(start, set()), links)


def order_of(ids: Collection[str], links: Mapping[str, set[str]]) -> list[str] | None:
    """Topological order. The smallest free id comes first. None for a cycle."""
    waiting = dict.fromkeys(ids, 0)
    for source in ids:
        for to in links.get(source, ()):
            waiting[to] += 1
    free = [i for i, n in waiting.items() if not n]
    heapify(free)
    result = []
    while free:
        current = heappop(free)
        result.append(current)
        for to in links.get(current, ()):
            waiting[to] -= 1
            if not waiting[to]:
                heappush(free, to)
    return result if len(result) == len(waiting) else None


def most_calls(nodes: Collection[ArchitectNode]) -> int:
    """Every branch counts, because a plan does not say which one runs."""
    return sum(n.max_calls * (1 + n.retries) for n in nodes if n.type in CALLING)


def validate(
    graph: ArchitectGraph, tools: Collection[str], destinations: Collection[str]
) -> ArchitectValidation:
    """`tools` and `destinations` are what the agent's code allows."""
    found: list[ArchitectIssue] = []

    def add(code, text, nodes=(), edges=()):
        found.append(
            ArchitectIssue(
                code=code,
                text=text,
                node_ids=sorted(set(nodes)),
                edge_ids=sorted(set(edges)),
            )
        )

    nodes: dict[str, ArchitectNode] = {}
    twice: set[str] = set()
    double: set[str] = set()
    for n in graph.nodes:
        if n.id in nodes:
            twice.add(n.id)
        nodes.setdefault(n.id, n)
    seen: set[str] = set()
    for e in graph.edges:
        (double if e.id in seen else seen).add(e.id)
    for id in sorted(twice):
        add("duplicate_id", f'Two steps have the id "{id}"', [id])
    for id in sorted(double):
        add("duplicate_id", f'Two connections have the id "{id}"', edges=[id])

    links: dict[str, set[str]] = defaultdict(set)
    back: dict[str, set[str]] = defaultdict(set)
    between: list[tuple[str, str, str]] = []
    fed: set[tuple[str, str]] = set()
    for e in graph.edges:
        source, to = nodes.get(e.source.node), nodes.get(e.to.node)
        gone = [x.node for x in (e.source, e.to) if x.node not in nodes]
        if source is None or to is None:
            add(
                "missing_reference",
                f'Connection "{e.id}" names a step that does not exist: {", ".join(gone)}',
                edges=[e.id],
            )
            continue
        links[source.id].add(to.id)
        back[to.id].add(source.id)
        between.append((e.id, source.id, to.id))
        out = next((p for p in source.outputs if p.name == e.source.port), None)
        into = next((p for p in to.inputs if p.name == e.to.port), None)
        if out is None:
            add(
                "missing_reference",
                f'"{source.name}" has no output "{e.source.port}"',
                [source.id],
                [e.id],
            )
        if into is None:
            add(
                "missing_reference",
                f'"{to.name}" has no input "{e.to.port}"',
                [to.id],
                [e.id],
            )
        else:
            fed.add((to.id, into.name))
        if out and into and out.type != into.type:
            add(
                "type_mismatch",
                f'"{source.name}" gives {out.type}, but "{to.name}" expects {into.type}',
                [source.id, to.id],
                [e.id],
            )
    for n in nodes.values():
        for p in n.inputs:
            if n.type != "start" and (n.id, p.name) not in fed:
                add(
                    "missing_reference",
                    f'Nothing is connected to the input "{p.name}" of "{n.name}"',
                    [n.id],
                )

    starts = [n.id for n in nodes.values() if n.type == "start"]
    stops = [n.id for n in nodes.values() if n.type == "stop"]
    reached = reach(starts, links)
    ending = reach(stops, back)
    if not starts:
        add("no_start", "There is no start")
    if not stops:
        add("no_stop", "There is no stop")
    for n in nodes.values():
        if starts and n.id not in reached:
            add("unreachable", f'No path leads from a start to "{n.name}"', [n.id])
        elif stops and n.id not in ending:
            add("dead_end", f'No path leads from "{n.name}" to a stop', [n.id])

    after = {id: beyond(id, links) for id in nodes}
    done: set[str] = set()
    for id in sorted(nodes):
        if id in done or id not in after[id]:
            continue
        ring = {x for x in after[id] if id in after[x]}
        done |= ring
        add(
            "cycle",
            "These steps lead back to each other: "
            + ", ".join(nodes[x].name for x in sorted(ring)),
            ring,
            [edge for edge, a, b in between if a in ring and b in ring],
        )

    for n in nodes.values():
        if n.type in CALLING:
            if n.max_calls < 1:
                add("no_limit", f'"{n.name}" has no limit of calls', [n.id])
            if n.timeout_s is None:
                add("no_limit", f'"{n.name}" has no time limit', [n.id])
        if n.type == "tool" and n.tool not in tools:
            add(
                "unknown_tool",
                f'"{n.name}" names no tool'
                if n.tool is None
                else f'The tool "{n.tool}" is not registered for this agent',
                [n.id],
            )
        if n.type == "handoff" and n.destination not in destinations:
            add(
                "unauthorized_destination",
                f'"{n.name}" names no destination'
                if n.destination is None
                else f'This agent does not send to "{n.destination}"',
                [n.id],
            )
    most = most_calls([n for n in nodes.values() if n.id in reached])
    if graph.max_calls < 1:
        # A plan that calls nothing needs no limit.
        if any(n.type in CALLING for n in nodes.values()):
            add("no_limit", "The workflow has no limit of calls")
    elif most > graph.max_calls:
        add(
            "too_many_calls",
            f"Up to {most} calls are possible, but the limit is {graph.max_calls}",
            [n.id for n in nodes.values() if n.id in reached and most_calls([n])],
        )
    found.sort(key=lambda i: (CODES.index(i.code), i.node_ids, i.edge_ids, i.text))
    return ArchitectValidation(
        valid=not found,
        issues=found,
        order=None if twice else order_of(nodes, links),
        calls=ArchitectCalls(most=most),
    )


# Invented times, so that a simulated trace has a shape. They say nothing about real time.
STUB_MS = {
    "start": 0,
    "step": 20,
    "check": 10,
    "model": 2000,
    "tool": 300,
    "handoff": 50,
    "stop": 0,
}
SPAN = {"model": "model", "tool": "tool"}


def simulate(
    graph: ArchitectGraph, order: list[str], faults: list[ArchitectFault]
) -> dict:
    """Runs stubs one after the other. Every loop here is bounded by the plan."""
    nodes = {n.id: n for n in graph.nodes}
    failing = {f.node: f for f in faults}
    spans: list[ArchitectSpan] = []
    clock = calls = 0

    def end(outcome, text):
        return {"outcome": outcome, "text": text, "calls": calls, "spans": spans}

    for id in order:
        n = nodes[id]
        fault = failing.get(id)
        for attempt in range(1 + n.retries):
            if n.type in CALLING:
                if calls >= graph.max_calls:
                    return end(
                        "limit",
                        f'It stopped before "{n.name}", because the limit of {graph.max_calls} calls was reached.',
                    )
                calls += 1
            broken = fault is not None and attempt < fault.times
            length = (
                (n.timeout_s or 0) * 1000
                if broken and fault and fault.kind == "timeout"
                else STUB_MS[n.type]
            )
            spans.append(
                ArchitectSpan.model_validate(
                    {
                        "id": f"{id}:{attempt + 1}",
                        "label": n.name
                        + (f", attempt {attempt + 1}" if attempt else ""),
                        "kind": SPAN.get(n.type, "local"),
                        "start_ms": clock,
                        "end_ms": clock + length,
                        "state": "failed" if broken else "done",
                        "simulated": True,
                    }
                )
            )
            clock += length
            if not broken:
                break
        else:
            tries = 1 + n.retries
            return end(
                "failed",
                f'It stopped at "{n.name}" after {tries} {"attempt" if tries == 1 else "attempts"}.',
            )
    return end("finished", "Every step ended.")


ORDER: tuple[Kind, ...] = ("function", "prompt", "assistant", "workflow")
MEETS: dict[Kind, tuple[Need, ...]] = {
    "function": ("fixed_rules",),
    "prompt": ("fixed_rules", "language"),
    "assistant": ("fixed_rules", "language", "tools"),
    "workflow": ("fixed_rules", "language", "tools", "several_steps"),
}
NEED = {
    "fixed_rules": "fixed rules",
    "language": "language",
    "tools": "tools",
    "several_steps": "several steps",
}


def compare(body: ArchitectCompare) -> ArchitectComparison:
    """The first option that meets every need, from the simplest kind upwards."""
    needs = list(dict.fromkeys(body.task.needs))
    rows = [
        ArchitectRow(
            **o.model_dump(),
            missing=(gone := [n for n in needs if n not in MEETS[o.kind]]),
            meets=not gone,
            cost_usd=0 if not o.model_calls else None,
        )
        for o in sorted(body.options, key=lambda o: ORDER.index(o.kind))
    ]
    best = next((r.kind for r in rows if r.meets), None)
    wanted = ", ".join(NEED[n] for n in needs)
    return ArchitectComparison(
        rows=rows,
        simplest=best,
        why=f"A {best} is the simplest of these that covers: {wanted}."
        if best and best != "assistant"
        else f"An assistant is the simplest of these that covers: {wanted}."
        if best
        else f"None of these covers: {wanted}.",
    )
