from atlas.core.models import Tool

MANIFESTS = {
    "helm": ("Chief of Staff", "#62DFB1", "Plan the next action and coordinate work."),
    "forge": (
        "Learning Architect",
        "#A99DF8",
        "Practice PyTorch and evaluation skills.",
    ),
    "prism": ("Research Scientist", "#62CFEA", "Examine research evidence."),
    "vector": (
        "Career Strategist",
        "#80AEFF",
        "Plan career moves using approved evidence.",
    ),
    "signal": ("Content Growth", "#FC9A9E", "Draft educational content."),
    "foundry": ("Product Engineer", "#F2BE75", "Build software and review progress."),
    "radar": ("Product Intelligence", "#BEDC82", "Compare product opportunities."),
    "lens": (
        "Evaluation Critic",
        "#FFAA78",
        "Replay saved outputs against a locked contract.",
    ),
    "loom": ("Agent Architect", "#96A6FF", "Review agent designs and trade-offs."),
}


def manifest(slug):
    title, accent, description = MANIFESTS[slug]
    tools = [
        Tool(name="read_memory", description="Read confirmed, shared memories."),
        Tool(
            name="read_artifact",
            description="Read one owned or explicitly approved artifact.",
        ),
    ]
    if slug == "forge":
        tools.append(Tool(name="read_skill_graph", description="Read skill progress."))
    if slug == "lens":
        tools.append(
            Tool(name="read_contract", description="Read an evaluation contract.")
        )
    from atlas.agents.plugin import plugins

    plugin = plugins().get(slug)
    if plugin:
        tools.extend(tool for tool, _ in plugin.tools.values())
    active = slug in ("forge", "lens") or bool(plugin and plugin.active)
    return {
        "slug": slug,
        "name": slug.upper(),
        "title": title,
        "description": description,
        "accent": accent,
        "status": "active" if active else "planned",
        "model_profile": "balanced",
        "tools": [t.model_dump() for t in tools],
        "budget": {"max_calls": 4, "max_tokens": 8192, "timeout_s": 120},
    }
