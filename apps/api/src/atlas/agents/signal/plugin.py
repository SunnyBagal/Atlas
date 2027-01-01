"""What SIGNAL offers to the shared core."""

from fastapi import APIRouter

from atlas.agents.plugin import Plugin
from atlas.core.models import Tool

from . import context, drafts, generate, ideas, publishing

router = APIRouter(prefix="/content", tags=["content"])
for part in (ideas, drafts, generate, publishing):
    router.include_router(part.router)

INSTRUCTIONS = """You help with ideas, drafts and results that are stored. The server decides every status, count, hash, claim and rate; never invent or change one. Nothing is ever posted: say "ready to copy", never "posted", unless a publication is recorded. Do not invent numbers, results, experiences or quotes. A confirmed statement was confirmed by the owner, not checked by you. Results show no causes, and unknown stays unknown. Private ideas are left out of your data: if something seems missing, say so and do not guess."""

TOOLS = {
    "read_ideas": (
        "List ideas that may be published, or read one by ID.",
        context.read_ideas,
    ),
    "read_drafts": (
        "List drafts that may be published, or read one by ID.",
        context.read_drafts,
    ),
    "read_results": (
        "Read engagement rates with their counts and limits.",
        context.read_results,
    ),
    "read_voice": ("Read audience, topics and tone.", context.read_voice),
}

PLUGIN = Plugin(
    slug="signal",
    router=router,
    active=True,
    jobs={
        "content_draft": generate.perform_draft,
        "content_edit": generate.perform_edit,
    },
    contexts={
        "idea": context.read_idea,
        "content_draft": context.read_draft,
        "publication": context.read_publication,
    },
    tools={
        name: (Tool(name=name, description=text), read)
        for name, (text, read) in TOOLS.items()
    },
    instructions=INSTRUCTIONS,
    next_actions=context.next_actions,
)
