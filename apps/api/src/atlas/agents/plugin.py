"""One agent's connection points to the shared core.

An agent package owns its routes, job kinds, chat context, read tools and Home
suggestions. Core code reads them from here, so agents never edit core files.
Plugins may import atlas.core.records, jobs, db and models, but not core.chat.
"""

from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any
from uuid import UUID

from fastapi import APIRouter

from atlas.core.models import Tool

Read = Callable[[UUID | None, Any], Awaitable[Any]]


@dataclass(frozen=True)
class Plugin:
    slug: str
    router: APIRouter
    active: bool = False
    # kind -> perform(job) returning commit(db); kinds must be unique in the app.
    jobs: dict[str, Callable] = field(default_factory=dict)
    # kind -> retry(db, old_run, payload, timeout_s) returning the new Run, for jobs
    # whose own records name their run. Without one the core queues the payload again.
    # Pass the timeout on as it is: None means the one of the revision in use.
    retries: dict[str, Callable] = field(default_factory=dict)
    # context kind -> read(id, db). Must return only what the agent may see.
    contexts: dict[str, Read] = field(default_factory=dict)
    # Read-only chat tools: (definition, read). `id` is None for list tools.
    tools: dict[str, tuple[Tool, Read]] = field(default_factory=dict)
    instructions: str = ""
    # next_actions(db) -> [{agent,title,detail,href}], most urgent first.
    next_actions: Callable[[Any], Awaitable[list[dict]]] | None = None
    # approval action -> decide(db, approval, approve), in the transaction of the
    # decision. Returns why it can no longer be approved, or None.
    decisions: dict[str, Callable[[Any, dict, bool], Awaitable[str | None]]] = field(
        default_factory=dict
    )


def plugins() -> dict[str, Plugin]:
    # Imported late: plugins import core modules that import this one.
    from atlas.agents.foundry.plugin import PLUGIN as foundry
    from atlas.agents.helm.plugin import PLUGIN as helm
    from atlas.agents.loom.plugin import PLUGIN as loom
    from atlas.agents.prism.plugin import PLUGIN as prism
    from atlas.agents.radar.plugin import PLUGIN as radar
    from atlas.agents.signal.plugin import PLUGIN as signal
    from atlas.agents.vector.plugin import PLUGIN as vector

    return {p.slug: p for p in (helm, vector, signal, foundry, prism, radar, loom)}
