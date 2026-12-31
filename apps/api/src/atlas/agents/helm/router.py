from fastapi import APIRouter

from . import journal, plans, work

router = APIRouter(prefix="/chief")
for part in (work, plans, journal):
    router.include_router(part.router)
