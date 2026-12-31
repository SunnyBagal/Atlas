"""Built-in interview questions with a versioned rubric. No model is needed."""

from collections.abc import Sequence
from dataclasses import dataclass

from .terms import canonical

RUBRIC_VERSION = 1


@dataclass(frozen=True)
class Question:
    prompt: str
    kind: str
    criteria: tuple[str, ...]
    explanation: str
    exercise_hint: str
    topics: tuple[str, ...] = ()


BANK = (
    Question(
        "A model scores 92% on your evaluation set and users still complain. How do you find out why?",
        "concept",
        (
            "Questions whether the set matches real use",
            "Looks at individual failures, not only the average",
            "Splits results by slice",
            "Proposes one next measurement",
        ),
        "An average hides which cases fail. Compare the set with real traffic, read a sample of failures, group them, and add the missing cases before changing the model.",
        "Take ten failures from a past run, name a category for each and count them.",
        ("LLM evaluation", "Machine learning", "LLM"),
    ),
    Question(
        "How would you decide whether candidate B is really better than baseline A on 200 matched cases?",
        "concept",
        (
            "Uses paired results",
            "Mentions uncertainty, such as an interval",
            "Looks at regressions separately",
            "States a decision rule before seeing results",
        ),
        "Pair the cases, count improved and regressed ones, put an interval on the difference, and hold it against a rule fixed in advance. Critical regressions can block a better average.",
        "Replay a paired dataset in LENS and predict the gate before opening the result.",
        ("LLM evaluation", "Statistics", "A/B testing"),
    ),
    Question(
        "When would you trust a model as a judge, and how would you check it?",
        "concept",
        (
            "Compares the judge with human labels",
            "Names a bias such as order or length",
            "Limits what the judge decides",
        ),
        "Measure agreement with people on a labelled sample, swap the order of answers to expose position bias, and keep checks that code can do out of the judge's hands.",
        "Label 20 pairs yourself, then measure how often a judge agrees when the order is swapped.",
        ("LLM evaluation", "LLM"),
    ),
    Question(
        "Your PyTorch training loss stops falling after a few hundred steps. What do you check, in order?",
        "concept",
        (
            "Tries to overfit one small batch",
            "Checks data and labels",
            "Checks learning rate and gradients",
            "Changes one thing at a time",
        ),
        "Overfitting a single batch separates a bug from a tuning problem. Then inspect inputs and labels, gradient norms and the learning rate, one change at a time.",
        "Break a training loop on purpose, such as a missing zero_grad, and find it from the loss curve alone.",
        ("PyTorch", "Deep learning", "Machine learning"),
    ),
    Question(
        "Explain what happens between loss.backward() and optimizer.step().",
        "concept",
        (
            "Says gradients are stored on parameters",
            "Says gradients accumulate until cleared",
            "Says step reads gradients to update weights",
        ),
        "backward() adds gradients to each parameter's .grad. step() reads them and updates the weights. Without zero_grad() the next backward adds to the old values.",
        "Compute one update by hand for a one-weight model and compare it with PyTorch.",
        ("PyTorch", "Deep learning"),
    ),
    Question(
        "Design an evaluation pipeline that runs before every model release.",
        "design",
        (
            "Defines the decision and the metric first",
            "Versions data, prompts and models",
            "Handles timeouts and missing answers",
            "Says who can override and how it is recorded",
            "Names a cost or time limit",
        ),
        "Start from the release decision. Fix the dataset version and rule, run both candidates, count missing answers against the candidate, and store the result with its inputs so it can be repeated.",
        "Write a one-page contract for one release decision: metric, slices, critical cases and the rule.",
        ("LLM evaluation", "MLOps", "CI/CD"),
    ),
    Question(
        "Design a question-answering system over private documents. How do you know when it is wrong?",
        "design",
        (
            "Evaluates retrieval apart from the answer",
            "Requires sources for answers",
            "Handles no relevant document",
            "Covers access control",
        ),
        "Measure whether the right passage was found before judging the answer. Filter by access rights before search, cite passages, and let the system say it does not know.",
        "Build ten questions with known source passages and measure how often they are retrieved.",
        ("RAG", "LLM", "Vector databases"),
    ),
    Question(
        "Design a tool-using agent that may change customer data. Where do you put the limits?",
        "design",
        (
            "Separates reading from writing",
            "Requires approval for risky actions",
            "Treats tool output as untrusted",
            "Logs actions so they can be reviewed",
        ),
        "Give the agent typed tools with the least access it needs, make writes wait for approval of the exact payload, and never let retrieved text act as instructions.",
        "List every tool of one agent and mark which could do harm if the input were hostile.",
        ("LLM", "Prompt engineering", "LangChain"),
    ),
    Question(
        "Tell me about a time a result you reported turned out to be wrong.",
        "behavioral",
        (
            "Describes a real situation",
            "Says what you did yourself",
            "Says how it was found",
            "Names what changed afterwards",
        ),
        "A good answer names the mistake plainly, your own part in it, how it came to light and the check you added.",
        "Write the story in five sentences: situation, task, action, result, lesson.",
    ),
    Question(
        "Tell me about a disagreement on a technical decision and how it ended.",
        "behavioral",
        (
            "Describes a real situation",
            "Explains the other view fairly",
            "Uses evidence to decide",
            "Names the outcome",
        ),
        "Interviewers look for whether you understood the other side and what evidence settled it, not for whether you won.",
        "Write the strongest version of the view you disagreed with in two sentences.",
    ),
)


def for_skill(name: str) -> tuple[Question, Question]:
    return (
        Question(
            f"Walk me through the most demanding thing you have done with {name}. What would you do differently?",
            "behavioral",
            (
                "Describes work you did yourself",
                "Gives a concrete technical detail",
                "Names a limit or mistake",
            ),
            "Pick one piece of work you can show. Say what was hard, what you chose and why, and what you would change now.",
            f"Write a half-page note on one piece of {name} work and link it as evidence.",
            (name,),
        ),
        Question(
            f"When would {name} be the wrong choice?",
            "concept",
            (
                "Names a real limit",
                "Names an alternative",
                "Ties the choice to a requirement",
            ),
            "Knowing where a tool stops helping shows more than listing its features. Tie the answer to a requirement such as scale, latency, cost or team skills.",
            f"Compare {name} with one alternative on a small task and write down what decided it.",
            (name,),
        ),
    )


def choose(topics: Sequence[str], count: int) -> list[Question]:
    """Questions on the given topics first, then general ones. Same input, same list."""
    wanted = [canonical(t) for t in topics]
    own = [q for t in wanted[:3] for q in for_skill(t)]
    near = [q for q in BANK if set(q.topics) & set(wanted)]
    rest = [q for q in BANK if q not in near]
    # Alternate, so that a short interview is not all of one sort.
    mixed: list[Question] = []
    for i in range(max(len(own), len(near))):
        mixed += near[i : i + 1] + own[i : i + 1]
    return (mixed + rest)[:count]
