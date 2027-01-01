"""Turns a PDF from outside into passages, without trusting it.

All reading happens in `extract_child.py`: a separate process without network, without
write access and with limits for time, memory and output. Its answer is checked again here.
"""

import asyncio
import json
import os
import stat
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from atlas.agents.forge.sandbox import LIB, PYTHON, SANDBOX, policy
from atlas.core.process import limited

MOST_BYTES = 30_000_000
TIMEOUT = 60  # seconds; a job that calls extract needs a little more
MEMORY_MB = 768
MOST_OUTPUT = 24_000_000
REASONS = {
    "missing": "The file is missing or cannot be opened.",
    "size": "The file is larger than 30 MB.",
    "type": "This is not a PDF file.",
    "encrypted": "The PDF is encrypted, so it cannot be read.",
    "broken": "The PDF is damaged or cut off, so it cannot be read.",
    "pages": "The PDF has more than 1,000 pages.",
    "large": "The PDF unpacks to more data than is allowed.",
    "no_text": "The PDF holds no readable text. It may be a scan or contain only pictures.",
    "time": "Reading the PDF took too long, so it was stopped.",
    "memory": "Reading the PDF needed too much memory, so it was stopped.",
    "failed": "The PDF could not be read.",
    "sandbox": "This computer cannot read PDF files safely, so the file was not opened.",
}


class Unreadable(ValueError):
    """Why there is no text. `reason` is a fixed sentence that may be stored and shown."""

    def __init__(self, code: str):
        self.reason = REASONS[code]
        super().__init__(self.reason)


@dataclass(frozen=True)
class ExtractedPassage:
    page: int
    section: str | None
    position: int  # counts from 1 through the whole file
    text: str


@dataclass(frozen=True)
class Extracted:
    pages: int
    empty_pages: list[int]
    passages: list[ExtractedPassage]
    title: str | None
    warnings: list[str]


def read_only(work: Path) -> str:
    """FORGE's sandbox without its one writable folder: not even an empty file."""
    return policy(work, writes=False)


def _load(path: Path) -> bytes:
    try:
        # Not through a link, and without waiting for a pipe that nobody writes to.
        handle = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with open(handle, "rb") as file:
            if not stat.S_ISREG(os.fstat(handle).st_mode):
                raise Unreadable("missing")
            data = file.read(MOST_BYTES + 1)
    except OSError:
        raise Unreadable("missing") from None
    if len(data) > MOST_BYTES:
        raise Unreadable("size")
    return data


def _checked(answer: Any) -> Extracted:
    """The child read a hostile file, so its answer is untrusted too."""
    pages, empty = answer["pages"], answer["empty_pages"]
    title, warnings = answer["title"], answer["warnings"]
    found = [
        ExtractedPassage(p["page"], p["section"], p["position"], p["text"])
        for p in answer["passages"]
    ]
    good = (
        type(pages) is int
        and 0 < pages <= 1000
        and all(type(n) is int and 0 < n <= pages for n in empty)
        and (title is None or isinstance(title, str) and len(title) <= 500)
        and len(warnings) <= 5
        and all(isinstance(w, str) and len(w) <= 200 for w in warnings)
        and found != []
        and all(
            type(p.page) is int
            and 0 < p.page <= pages
            and p.position == n
            and (p.section is None or isinstance(p.section, str))
            and isinstance(p.text, str)
            and p.text.strip()
            and "\0" not in p.text
            for n, p in enumerate(found, 1)
        )
    )
    if not good:
        raise ValueError
    return Extracted(pages, list(empty), found, title, list(warnings))


async def extract(path: Path) -> Extracted:
    """The text of a PDF as passages. Raises `Unreadable` with a reason for the owner."""
    data = await asyncio.to_thread(_load, path)
    if not SANDBOX.exists():
        raise Unreadable("sandbox")
    with tempfile.TemporaryDirectory(prefix="atlas-pdf-") as folder:
        work = Path(folder).resolve()
        (work / "tmp").mkdir(mode=0o700)
        child = work / "extract_child.py"
        child.write_bytes(Path(__file__).with_name("extract_child.py").read_bytes())
        command = [str(SANDBOX), "-p", read_only(work), str(PYTHON), "-I", "-B", "-S"]
        try:
            code, out, err = await limited(
                [*command, str(child), str(LIB), str(TIMEOUT)],
                data,
                timeout=TIMEOUT,
                rss_mb=MEMORY_MB,
                limit=MOST_OUTPUT,
                cwd=work,
                env={"HOME": str(work), "TMPDIR": str(work / "tmp"), "LC_ALL": "C"},
            )
        except TimeoutError:
            raise Unreadable("time") from None
        except ValueError as error:
            memory = "memory" in str(error)
            raise Unreadable("memory" if memory else "large") from None
        except OSError:
            raise Unreadable("sandbox") from None
    if code:
        raise Unreadable("sandbox" if b"sandbox-exec:" in err else "failed")
    try:
        answer = json.loads(out)
        if isinstance(answer, dict) and answer.get("error") in REASONS:
            raise Unreadable(answer["error"])
        return _checked(answer)
    except Unreadable:
        raise
    except (ValueError, KeyError, TypeError, RecursionError):
        raise Unreadable("failed") from None
