"""What RADAR offers to the shared core. Inactive until its first workflow works."""

from fastapi import APIRouter

from atlas.agents.plugin import Plugin

router = APIRouter(prefix="/intel", tags=["intel"])
PLUGIN = Plugin(slug="radar", router=router)
