"""Bounded I/O and process-group cleanup, including on worker cancellation."""

import asyncio
import os
import signal
from contextlib import suppress

import psutil


async def limited(
    command,
    stdin,
    timeout,
    rss_mb=512,
    limit=1_000_000,
    check_resources=None,
    exchange=None,
    **options,
):
    p = await asyncio.create_subprocess_exec(
        *command,
        start_new_session=True,
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
        **options,
    )

    async def monitor():
        try:
            child = psutil.Process(p.pid)
        except psutil.NoSuchProcess:
            return
        while p.returncode is None:
            with suppress(psutil.NoSuchProcess):
                if child.memory_info().rss > rss_mb * 1024**2:
                    raise ValueError("memory limit")
            if check_resources:
                check_resources()
            await asyncio.sleep(0.06)

    async def read(stream):
        data = bytearray()
        while chunk := await stream.read(65536):
            data.extend(chunk)
            if len(data) > limit:
                raise ValueError("output limit")
        return bytes(data)

    async def send():
        assert p.stdin
        with suppress(BrokenPipeError, ConnectionResetError):
            if exchange:
                await exchange(p.stdin)
            else:
                p.stdin.write(stdin)
            await p.stdin.drain()
        p.stdin.close()

    tasks = [
        asyncio.create_task(c)
        for c in (read(p.stdout), read(p.stderr), send(), monitor(), p.wait())
    ]
    try:
        async with asyncio.timeout(timeout):
            await asyncio.gather(*tasks)
        if check_resources:
            check_resources()
        return p.returncode, tasks[0].result(), tasks[1].result()
    finally:
        with suppress(ProcessLookupError):
            os.killpg(p.pid, signal.SIGKILL)
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        if p.returncode is None:
            await p.communicate()
