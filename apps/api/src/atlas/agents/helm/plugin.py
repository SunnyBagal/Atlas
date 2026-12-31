from atlas.agents.plugin import Plugin
from atlas.core.models import Tool

from . import context
from .router import router

INSTRUCTIONS = """You explain stored tasks, plans, goals, reviews and decisions. The server computes every plan, order, total and status; never invent, change or claim to save one. Say "proposed" for a plan that is not accepted. Private items are left out of your data: if something seems missing, say so and do not guess what it is. An estimate is an assumption, not a fact. Nothing here writes to a calendar."""

PLUGIN = Plugin(
    slug="helm",
    router=router,
    active=True,
    contexts={
        "task": context.read_task,
        "plan": context.read_plan,
        "goal": context.read_goal,
        "review": context.read_review,
        "decision": context.read_decision,
    },
    tools={
        "read_tasks": (
            Tool(
                name="read_tasks",
                description="List unfinished tasks that are not private, or read one by ID.",
            ),
            context.read_tasks,
        ),
        "read_day": (
            Tool(
                name="read_day",
                description="Read the plan for today, or one plan by ID, without private items.",
            ),
            context.read_day,
        ),
        "read_goals": (
            Tool(
                name="read_goals",
                description="List active and paused goals, or read one by ID.",
            ),
            context.read_goals,
        ),
    },
    instructions=INSTRUCTIONS,
    next_actions=context.next_actions,
)
