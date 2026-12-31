import re

from atlas.core.models import RunResult

INSTRUCTIONS = """Give a specific hint appropriate to the evidence, then ask the learner to try the next step and predict or explain the outcome. Ask a clarifying question when the task is unclear. Never claim a test passed without evidence."""


def coach(answer: RunResult) -> RunResult:
    text = answer.summary
    if not re.search(
        r"(?i)\b(hint|clue|consider|check|compare|inspect|start by)\b", text
    ):
        text += "\n\nHint — trace the smallest example by hand and check the first place the output differs from your prediction."
    if not re.search(r"(?i)\b(try|attempt|predict|implement|show me|can you)\b", text):
        text += (
            "\n\nCan you try that step and show what you expected and what happened?"
        )
    return answer.model_copy(update={"summary": text})
