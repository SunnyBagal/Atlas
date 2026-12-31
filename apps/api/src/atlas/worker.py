"""Short lease transactions. Only the current lease may commit domain changes."""

import asyncio
import logging
import signal
from contextlib import suppress

from atlas.core.db import engine, execute, first, uid
from atlas.core.jobs import claim, event, finish


async def heartbeat():
    worker = uid()
    while True:
        async with engine.begin() as db:
            await execute(
                db,
                "insert into core.workers(id,heartbeat) values(:id,now()) on conflict(id) do update set heartbeat=now()",
                id=worker,
            )
            await execute(
                db, "delete from core.workers where heartbeat<now()-interval '1 day'"
            )
        await asyncio.sleep(3)


async def dispatch(job):
    from atlas.agents.plugin import plugins

    for plugin in plugins().values():
        if job["kind"] in plugin.jobs:
            return await plugin.jobs[job["kind"]](job)
    if job["kind"] == "attempt":
        from atlas.agents.forge.router import perform as attempt

        return await attempt(job)
    elif job["kind"] == "replay":
        from atlas.agents.lens.router import perform as replay

        return await replay(job)
    else:
        from atlas.core.chat import perform
    return await perform(job)


async def valid(db, job):
    return await first(
        db,
        "select run_id from core.jobs where lease_id=:l and run_id=:id and not done and lease_until>clock_timestamp() for update",
        l=job["lease_id"],
        id=job["run_id"],
    )


async def process(job):
    id = job["run_id"]
    task = asyncio.create_task(dispatch(job))
    try:
        async with asyncio.timeout(job["timeout_s"]):
            while not (await asyncio.wait([task], timeout=0.35))[0]:
                async with engine.begin() as db:
                    if not await valid(db, job):
                        return
                    await execute(
                        db,
                        "update core.jobs set lease_until=now()+interval '15 seconds' where run_id=:id",
                        id=id,
                    )
            commit = await task
            async with engine.begin() as db:
                if not await valid(db, job):
                    return
                result = await commit(db)
                await event(db, id, "step", label=job["kind"], state="done")
                await finish(db, id, "succeeded", result=result)
    except Exception as exc:  # noqa: BLE001 - job failure boundary
        logging.getLogger(__name__).warning(
            "Job %s attempt %s: %s", id, job["attempts"], type(exc).__name__
        )
        async with engine.begin() as db:
            if not await valid(db, job):
                return
            await event(db, id, "step", label=job["kind"], state="failed")
            if (
                isinstance(exc, (ConnectionError, OSError))
                and not isinstance(exc, TimeoutError)
                and job["attempts"] < 3
            ):
                await execute(
                    db,
                    "update core.jobs set lease_until=null,lease_id=null,available_at=now()+make_interval(secs=>:s) where run_id=:id",
                    id=id,
                    s=2 ** job["attempts"],
                )
                await execute(
                    db, "update core.runs set status='queued' where id=:id", id=id
                )
                await event(db, id, "status", status="queued")
            else:
                timeout = isinstance(exc, TimeoutError)
                await finish(
                    db,
                    id,
                    "failed",
                    error={
                        "code": "timeout" if timeout else "execution_error",
                        "message": "Run timed out"
                        if timeout
                        else "Execution failed. Check inputs, provider and budget.",
                    },
                )
    finally:
        if not task.done():
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task


async def work():
    while True:
        async with engine.begin() as db:
            job = await claim(db)
        if job:
            await process(job)
        else:
            await asyncio.sleep(0.35)


async def main():
    stop = asyncio.Event()
    for sig in [signal.SIGTERM, signal.SIGINT]:
        asyncio.get_running_loop().add_signal_handler(sig, stop.set)
    tasks = [asyncio.create_task(c()) for c in (heartbeat, work, stop.wait)]
    try:
        done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        for t in done:
            t.result()
    finally:
        for t in tasks:
            t.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
