from fastapi import APIRouter

from atlas.agents.plugin import Plugin

router = APIRouter(prefix="/chief")
PLUGIN = Plugin(slug="helm", router=router)
