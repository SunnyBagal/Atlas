from fastapi import APIRouter

from atlas.agents.plugin import Plugin

router = APIRouter(prefix="/career")
PLUGIN = Plugin(slug="vector", router=router)
