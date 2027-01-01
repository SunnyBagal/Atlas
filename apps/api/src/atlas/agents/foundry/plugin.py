"""What FOUNDRY offers to the shared core."""

from fastapi import APIRouter

from atlas.agents.plugin import Plugin

router = APIRouter(prefix="/build", tags=["build"])

PLUGIN = Plugin(slug="foundry", router=router)
