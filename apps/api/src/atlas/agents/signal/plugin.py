"""What SIGNAL offers to the shared core."""

from fastapi import APIRouter

from atlas.agents.plugin import Plugin

router = APIRouter(prefix="/content", tags=["content"])

PLUGIN = Plugin(slug="signal", router=router)
