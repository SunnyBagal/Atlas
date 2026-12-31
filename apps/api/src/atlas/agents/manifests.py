from atlas.core.models import Tool

MANIFESTS = {
    "helm": ("Chief of Staff", "#62DFB1", "Plan the next action and coordinate work."),
    "forge": (
        "Learning Architect",
        "#A99DF8",
        "Practice PyTorch and evaluation skills.",
    ),
    "prism": ("Research Scientist", "#7CDADF", "Examine research evidence."),
    "vector": (
        "Career Strategist",
        "#8EA8FF",
        "Plan career moves using approved evidence.",
    ),
    "signal": ("Content Growth", "#F6BA73", "Draft educational content."),
    "foundry": ("Product Engineer", "#ACD681", "Build software and review progress."),
    "radar": ("Product Intelligence", "#76BBFB", "Compare product opportunities."),
    "lens": (
        "Evaluation Critic",
        "#FFAA78",
        "Replay saved outputs against a locked contract.",
    ),
    "loom": ("Agent Architect", "#E89ABE", "Review agent designs and trade-offs."),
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
    return {
        "slug": slug,
        "name": slug.upper(),
        "title": title,
        "description": description,
        "accent": accent,
        "status": "active" if slug in ("forge", "lens") else "planned",
        "model_profile": "balanced",
        "tools": [t.model_dump() for t in tools],
        "budget": {"max_calls": 4, "max_tokens": 8192, "timeout_s": 120},
    }
