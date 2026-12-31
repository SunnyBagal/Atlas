FROM ghcr.io/astral-sh/uv:python3.13-bookworm-slim
WORKDIR /atlas/apps/api
COPY apps/api/pyproject.toml apps/api/uv.lock apps/api/alembic.ini ./
COPY apps/api/src src
COPY apps/api/migrations migrations
COPY Atlas_build/runtime /atlas/Atlas_build/runtime
COPY Atlas_build/fixtures /atlas/Atlas_build/fixtures
COPY curriculum /atlas/curriculum
RUN uv sync --locked --no-dev
ENV PATH="/atlas/apps/api/.venv/bin:$PATH"
