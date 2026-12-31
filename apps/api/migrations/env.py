import asyncio

from alembic import context

from atlas.core.db import engine


def migrate(conn):
    context.configure(connection=conn)
    with context.begin_transaction():
        context.run_migrations()


async def main():
    async with engine.connect() as conn:
        await conn.run_sync(migrate)
    await engine.dispose()


asyncio.run(main())
