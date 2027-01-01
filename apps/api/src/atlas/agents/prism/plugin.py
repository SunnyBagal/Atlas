"""What PRISM offers to the shared core. Inactive until its first workflow works."""

from fastapi import APIRouter

from atlas.agents.plugin import Plugin

router = APIRouter(prefix="/research", tags=["research"])
PLUGIN = Plugin(slug="prism", router=router)
