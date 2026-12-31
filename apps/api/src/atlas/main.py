import shutil

from fastapi import FastAPI
from sqlalchemy.exc import SQLAlchemyError

from atlas.agents.forge import router as forge
from atlas.agents.lens import router as lens
from atlas.core.db import engine, one

app = FastAPI(title="Atlas", version="0.1.0", docs_url=None, redoc_url=None)


@app.get("/api/health")
async def health():
    db = False
    worker = {"alive": False, "last_heartbeat": None}
    try:
        async with engine.connect() as conn:
            worker = await one(
                conn,
                "select coalesce(max(heartbeat)>now()-interval '15 seconds',false) alive,max(heartbeat) last_heartbeat from core.workers",
            )
            db = True
    except (SQLAlchemyError, OSError, TimeoutError):
        db = False
    available = bool(shutil.which("sandbox-exec"))
    return {
        "status": "ok" if db and worker["alive"] else "degraded",
        "db": db,
        "worker": worker,
        "sandbox": {
            "available": available,
            "reason": None if available else "sandbox-exec not configured",
        },
        "version": app.version,
    }


from fastapi import Depends

from atlas.core import auth, jobs, records, settings

auth.install(app)
app.include_router(auth.router, prefix="/api")


def register(router):
    app.include_router(router, prefix="/api", dependencies=[Depends(auth.authorized)])


for r in (settings, jobs, records, lens, forge):
    register(r.router)
