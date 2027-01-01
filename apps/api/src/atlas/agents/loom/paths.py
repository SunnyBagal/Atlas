"""What the code of each agent really does, written down from its handlers.

A test checks that each job, tool and destination named here exists in the code.
"""

from uuid import UUID, uuid5

from atlas.core.db import WORKSPACE

from .models import ArchitectGraph

# Where an agent offers to send its work: the types of its share routes. HELM
# hands out work by the general route, which takes any destination.
SENDS: dict[str, tuple[str, ...]] = {
    "helm": ("forge", "prism", "vector", "signal", "foundry", "radar", "lens", "loom"),
    "forge": ("vector", "signal"),
    "prism": ("forge", "lens", "signal", "radar"),
    "vector": ("helm",),
    "signal": (),
    "foundry": ("signal", "lens", "helm", "vector"),
    "radar": ("foundry", "helm"),
    "lens": (),
    "loom": (),
}
# Jobs that are not in a plug-in.
CORE_JOBS = {"forge": ("attempt",), "lens": ("replay",)}
# These jobs call no model, and all but one set their own time. So no model
# profile and no number of calls reaches them.
NO_MODEL = {
    "attempt",
    "replay",
    "build_scan",
    "paper_extract",
    "paper_search",
    "prism_run",
}
# This one takes its time limit from the budget.
TIMED_BY_BUDGET = {"replay"}
# Fixed words for a trace. The title of a run may hold text of the owner.
LABELS = {
    "chat": "Chat answer",
    "attempt": "Run an exercise",
    "replay": "Compare saved outputs",
    "build_scan": "Index a repository",
    "build_suggest": "Suggest parts of a project",
    "paper_extract": "Read a PDF",
    "paper_search": "Search for papers",
    "prism_run": "Run an approved experiment",
    "prism_suggest": "Suggest parts of a review",
    "career_draft": "Write an application text",
    "career_interview": "Comment on an interview answer",
    "content_draft": "Write a draft",
    "content_edit": "Edit a sentence",
    "intel_suggest": "Suggest parts of a decision",
    "loom_suggest": "Suggest parts of a proposal",
}


def label_of(kind: str) -> str:
    return LABELS.get(kind, "Other job")


def jobs_of(agent: str) -> list[str]:
    from atlas.agents.plugin import plugins

    plugin = plugins().get(agent)
    return sorted({*CORE_JOBS.get(agent, ()), *(plugin.jobs if plugin else ())})


def contexts_of(agent: str) -> list[str]:
    from atlas.agents.plugin import plugins

    core = {
        "forge": ["attempt", "exercise", "lesson"],
        "lens": ["comparison", "contract"],
    }
    plugin = plugins().get(agent)
    return sorted(
        {"artifact", *core.get(agent, ()), *(plugin.contexts if plugin else ())}
    )


def applies_to(agent: str) -> dict[str, list[str]]:
    """Which jobs each setting reaches. Only the chat sends the prompt and uses tools."""
    jobs = jobs_of(agent)
    asking = ["chat", *(j for j in jobs if j not in NO_MODEL)]
    return {
        "prompt": ["chat"],
        "tools": ["chat"],
        "model_profile": asking,
        "budget": asking + [j for j in jobs if j in TIMED_BY_BUDGET],
    }


def _ports(text: str) -> list[dict]:
    return [
        dict(zip(("name", "type"), p.split(":"), strict=True)) for p in text.split()
    ]


def _step(id, name, type, inputs="", outputs="", **more) -> dict:
    return {
        "id": id,
        "name": name,
        "type": type,
        "inputs": _ports(inputs),
        "outputs": _ports(outputs),
    } | more


def _link(text: str) -> list[dict]:
    """ "a.x>b.y c.x>d.y" as connections."""
    result = []
    for pair in text.split():
        ends = [
            dict(zip(("node", "port"), e.split("."), strict=True))
            for e in pair.split(">")
        ]
        result.append({"id": pair.replace(">", "-"), "from": ends[0], "to": ends[1]})
    return result


def _asking(start, read, given, ask, check, save, result, title, purpose) -> dict:
    """The shape of every job that asks a model once and may repair the answer once."""
    return {
        "title": title,
        "purpose": purpose,
        "kind": "prompt",
        "max_calls": 2,
        "nodes": [
            _step("a", start, "start", "", "request:Request"),
            _step("b", read, "step", "request:Request", f"data:{given}"),
            _step(
                "c",
                ask,
                "model",
                f"data:{given}",
                "answer:JSON",
                max_calls=1,
                timeout_s=120,
                retries=1,
            ),
            _step("d", check, "check", "answer:JSON", f"result:{result}"),
            _step("e", save, "step", f"result:{result}", f"saved:{result}"),
            _step("f", "Ready for the owner", "stop", f"saved:{result}"),
        ],
        "edges": _link(
            "a.request>b.request b.data>c.data c.answer>d.answer d.result>e.result e.saved>f.saved"
        ),
    }


PATHS: dict[str, dict] = {
    "helm": {
        "job": "chat",
        "title": "Answer a question about the day",
        "purpose": "HELM plans with fixed rules and has no job with a model. This is its chat, with one tool as the example.",
        "kind": "assistant",
        "max_calls": 3,
        "nodes": [
            _step("a", "Question asked", "start", "", "question:Text"),
            _step(
                "b",
                "Choose a tool",
                "model",
                "question:Text",
                "request:ToolRequest",
                max_calls=1,
                timeout_s=120,
            ),
            _step(
                "c",
                "Read the tasks",
                "tool",
                "request:ToolRequest",
                "tasks:Tasks",
                tool="read_tasks",
                max_calls=1,
                timeout_s=120,
            ),
            _step(
                "d",
                "Answer",
                "model",
                "tasks:Tasks",
                "answer:JSON",
                max_calls=1,
                timeout_s=120,
            ),
            _step(
                "e",
                "Check the form of the answer",
                "check",
                "answer:JSON",
                "message:Text",
            ),
            _step("f", "Answer shown", "stop", "message:Text"),
        ],
        "edges": _link(
            "a.question>b.question b.request>c.request c.tasks>d.tasks d.answer>e.answer e.message>f.message"
        ),
    },
    "forge": {
        "job": "attempt",
        "title": "Check an exercise",
        "purpose": "Runs the learner's code in the sandbox against the tests. No model takes part.",
        "kind": "function",
        "max_calls": 0,
        "nodes": [
            _step("a", "Code sent", "start", "", "attempt:Attempt"),
            _step(
                "b",
                "Read the exercise version",
                "step",
                "attempt:Attempt",
                "work:Exercise",
            ),
            _step(
                "c",
                "Run the code in the sandbox",
                "step",
                "work:Exercise",
                "output:TestResults",
            ),
            _step(
                "d",
                "Save the result and the progress",
                "step",
                "output:TestResults",
                "saved:Attempt",
            ),
            _step("e", "Result shown", "stop", "saved:Attempt"),
        ],
        "edges": _link(
            "a.attempt>b.attempt b.work>c.work c.output>d.output d.saved>e.saved"
        ),
    },
    "prism": {
        "job": "prism_suggest",
        **_asking(
            "Suggestion asked for",
            "Read the review and its passages",
            "Passages",
            "Propose text or claims",
            "Check quotes and fields",
            "Save the proposals",
            "Proposals",
            "Suggest parts of a review",
            "Proposes text from the saved passages. The owner accepts or rejects each part.",
        ),
    },
    "vector": {
        "job": "career_draft",
        **_asking(
            "Draft asked for",
            "Read the job, the resume and the evidence",
            "Material",
            "Write or edit the text",
            "Check every new claim",
            "Save the draft",
            "Draft",
            "Write an application text",
            "From a job and an approved resume to a draft with marked claims.",
        ),
    },
    "signal": {
        "job": "content_draft",
        **_asking(
            "Idea chosen",
            "Read the sources and the voice",
            "Material",
            "Write the draft",
            "Check the form of the draft",
            "Save the draft and list its claims",
            "Draft",
            "Write a draft",
            "From an idea with sources to a draft. The owner confirms each claim.",
        ),
    },
    "foundry": {
        "job": "build_suggest",
        **_asking(
            "Suggestion asked for",
            "Read the brief",
            "Brief",
            "Propose parts",
            "Check each proposal",
            "Save the proposals",
            "Proposals",
            "Suggest parts of a project",
            "Proposes small changes. The owner accepts or rejects each one.",
        ),
    },
    "radar": {
        "job": "intel_suggest",
        **_asking(
            "Suggestion asked for",
            "Read the decision and public feedback",
            "Evidence",
            "Propose text, a trial or groups",
            "Drop figures without a source",
            "Save the proposals",
            "Proposals",
            "Suggest parts of a decision",
            "Proposes from stored records only. The owner accepts or rejects each one.",
        ),
    },
    "lens": {
        "job": "replay",
        "title": "Compare saved outputs",
        "purpose": "Scores saved outputs against a locked contract. No model takes part.",
        "kind": "function",
        "max_calls": 0,
        "nodes": [
            _step("a", "Comparison started", "start", "", "run:EvalRun"),
            _step(
                "b",
                "Read the contract and the cases",
                "step",
                "run:EvalRun",
                "cases:Cases",
            ),
            _step("c", "Score both variants", "step", "cases:Cases", "scores:Scores"),
            _step(
                "d",
                "Apply the decision rule",
                "check",
                "scores:Scores",
                "report:Comparison",
            ),
            _step("e", "Comparison saved", "stop", "report:Comparison"),
        ],
        "edges": _link(
            "a.run>b.run b.cases>c.cases c.scores>d.scores d.report>e.report"
        ),
    },
    "loom": {
        "job": "loom_suggest",
        **_asking(
            "Suggestion asked for",
            "Read the proposal, the traces and the setup",
            "Facts",
            "Propose parts of the proposal",
            "Check fields and figures",
            "Save the proposals",
            "Proposals",
            "Suggest parts of a proposal",
            "Proposes text only. It changes no setup.",
        ),
    },
}


def path_id(agent: str) -> UUID:
    return uuid5(WORKSPACE, "architect/path/" + agent)


def path_of(agent: str) -> dict | None:
    """The workflow of the code, in the form of the API and without its issues."""
    path = PATHS.get(agent)
    if not path:
        return None
    graph = ArchitectGraph.model_validate(
        {k: path[k] for k in ("nodes", "edges", "max_calls")}
    )
    return {
        "id": path_id(agent),
        "version": 1,
        "agent": agent,
        "source": "code",
        "is_demo": False,
        **{k: path[k] for k in ("title", "purpose", "kind", "max_calls")},
        "nodes": graph.model_dump(mode="json")["nodes"],
        "edges": graph.model_dump(mode="json", by_alias=True)["edges"],
    }
