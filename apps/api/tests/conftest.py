import os

# Parallel workers may use their own database, always named atlas_test*.
os.environ["ATLAS_DB"] = os.environ.get("ATLAS_TEST_DB", "atlas_test")
os.environ.pop("ATLAS_DATABASE_URL", None)
os.environ["ATLAS_API_PORT"] = "8000"
import httpx
import pytest

from atlas.core.db import DATA, engine, execute
from atlas.main import app
from atlas.seed import seed, token_file


@pytest.fixture
async def client():
    assert engine.url.database.startswith("atlas_test")
    token_file()
    async with engine.begin() as db:
        await execute(db, "truncate core.workspaces cascade")
        await seed(db)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://localhost:8000/api/",
        headers={"Authorization": "Bearer " + (DATA / "token").read_text()},
    ) as c:
        yield c
    await engine.dispose()
