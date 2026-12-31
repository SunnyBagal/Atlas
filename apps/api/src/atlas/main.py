import shutil

from fastapi import Depends, FastAPI
from sqlalchemy.exc import SQLAlchemyError

from atlas.agents.forge import router as forge
from atlas.agents.lens import router as lens
from atlas.agents.plugin import plugins
from atlas.core import auth, chat, jobs, records, settings
from atlas.core.db import engine, one
from atlas.core.discovery import health as model_health
from atlas.core.models import Health

app = FastAPI(title="Atlas", version="0.1.0", docs_url=None, redoc_url=None)


@app.get("/api/health", response_model=Health)
async def health():
    db = False
    models = {"status": "unreachable", "detail": "Database unavailable."}
    worker = {"alive": False, "last_heartbeat": None}
    try:
        async with engine.connect() as conn:
            worker = await one(
                conn,
                "select coalesce(max(heartbeat)>now()-interval '15 seconds',false) alive,max(heartbeat) last_heartbeat from core.workers",
            )
            models = await model_health(conn)
            db = True
    except (SQLAlchemyError, OSError, TimeoutError):
        db = False
    available = bool(shutil.which("sandbox-exec"))
    return {
        "status": "ok" if db and worker["alive"] else "degraded",
        "db": db,
        "models": models,
        "worker": worker,
        "sandbox": {
            "available": available,
            "reason": None if available else "sandbox-exec not configured",
        },
        "version": app.version,
    }


auth.install(app)
app.include_router(auth.router, prefix="/api")


def register(router):
    app.include_router(router, prefix="/api", dependencies=[Depends(auth.authorized)])


for r in (settings, jobs, records, lens, forge, chat):
    register(r.router)
for plugin in plugins().values():
    register(plugin.router)
