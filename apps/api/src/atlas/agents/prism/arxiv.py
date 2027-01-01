"""Reads arXiv: typed identifiers, the search address, the answer and one small fetch.

Everything that comes back is untrusted text. Only the query leaves this computer.
"""

import asyncio
import fcntl
import os
import re
import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass
from datetime import date, datetime
from typing import Literal
from urllib.parse import unquote, urlencode, urljoin, urlsplit
from xml.etree.ElementTree import Element, ParseError, TreeBuilder
from xml.parsers import expat

import httpx

from atlas.core.db import DATA

HOST = "export.arxiv.org"
PATH = "/api/query"
TIMEOUT = 20  # seconds for one search, redirects included
MOST_BYTES = 2_000_000
PAUSE = 3.0  # seconds between two requests of this computer
LONGEST_WAIT = 30  # seconds to wait for a turn
MOST = 25
REDIRECTS = 2
REASONS = {
    "offline": "arXiv could not be reached.",
    "time": "arXiv did not answer in time.",
    "busy": "arXiv asks for a pause. Try again in a few minutes.",
    "waiting": "Other searches are waiting for arXiv. Try again in a minute.",
    "status": "arXiv answered with an error.",
    "host": "arXiv sent the request to another address, so it was stopped.",
    "size": "The answer of arXiv was larger than 2 MB, so it was not read.",
    "form": "The answer of arXiv could not be read.",
    "query": "arXiv did not accept this search.",
    "empty": "The search has no words that arXiv can look for.",
}


class SourceError(ValueError):
    """Why there is no result. `reason` is a fixed sentence that may be stored and shown."""

    def __init__(self, code: str):
        self.reason = REASONS[code]
        super().__init__(self.reason)


@dataclass(frozen=True)
class ArxivId:
    id: str  # without the version: "2401.01234" or "hep-th/9901001"
    version: int | None


@dataclass(frozen=True)
class Candidate:
    title: str
    authors: list[str]
    abstract: str | None
    arxiv_id: str
    version: int | None
    doi: str | None
    year: int | None  # of the first version
    published_on: date | None
    updated_on: date | None  # the day of this version
    venue: str | None
    url: str
    publication_status: Literal["current", "withdrawn"]


# Identifiers

DOI = re.compile(r"10\.\d{4,9}(?:\.\d+)*/[!-~]{1,200}")
DOI_START = re.compile(r"(?:https?://)?(?:dx\.|www\.)?doi\.org/|doi:\s*", re.IGNORECASE)
NEW_ID = re.compile(r"(\d{2})(\d{2})\.(\d{4,5})(?:v([1-9]\d{0,2}))?", re.ASCII)
OLD_ID = re.compile(
    r"([a-z]{2,8}(?:-[a-z]{2,8})?)(?:\.[a-z]{2})?/(\d{2})(\d{2})(\d{3})(?:v([1-9]\d{0,2}))?",
    re.IGNORECASE | re.ASCII,
)
ID_START = re.compile(
    r"(?:https?://)?(?:www\.|export\.)?arxiv\.org/(?:abs|pdf|html)/|arxiv:\s*",
    re.IGNORECASE,
)


def parse_doi(text: str) -> str | None:
    """A DOI without its address and in lower case, because case does not matter in it."""
    text = text.strip()
    start = DOI_START.match(text)
    if start:
        text = text[start.end() :]
        if "doi.org" in start[0].lower():
            text = unquote(re.split(r"[?#]", text)[0])
    return text.lower() if DOI.fullmatch(text) else None


def parse_arxiv_id(text: str) -> ArxivId | None:
    """Both forms, typed or as an address. Only months that arXiv had for that form."""
    text = text.strip()
    start = ID_START.match(text)
    if start:
        text = text[start.end() :]
        if "/" in start[0]:
            text = re.sub(r"(?:\.pdf)?/?$", "", re.split(r"[?#]", text)[0])
    if m := NEW_ID.fullmatch(text):
        year, month = int(m[1]), int(m[2])
        digits = 4 if (year, month) < (15, 1) else 5
        if (
            (year, month) < (7, 4)
            or not 1 <= month <= 12
            or len(m[3]) != digits
            or not int(m[3])
        ):
            return None
        return ArxivId(f"{m[1]}{m[2]}.{m[3]}", int(m[4]) if m[4] else None)
    if m := OLD_ID.fullmatch(text):
        year, month = int(m[2]), int(m[3])
        full = year + (1900 if year > 90 else 2000)
        if (
            not (1991, 8) <= (full, month) <= (2007, 3)
            or not 1 <= month <= 12
            or not int(m[4])
        ):
            return None
        id = f"{m[1].lower()}/{m[2]}{m[3]}{m[4]}"
        return ArxivId(id, int(m[5]) if m[5] else None)
    return None


# The question

COMMON = {
    "a",
    "an",
    "and",
    "andnot",
    "for",
    "in",
    "of",
    "on",
    "or",
    "the",
    "to",
    "with",
}


def build_query(text: str, max: int) -> str:
    """The address of a search. Words must all occur; "..." keeps words together.

    Operators and field names are not passed on, so the search is what the owner reads.
    """
    top = min(MOST, max if max > 0 else 1)
    typed = parse_arxiv_id(text)
    if typed:
        version = f"v{typed.version}" if typed.version else ""
        query = {"id_list": typed.id + version, "max_results": 1}
    else:
        terms = []
        for quoted, word in re.findall(r'"([^"]*)"|([^\s"]+)', text[:500]):
            words = re.findall(r"[^\W_]+", quoted or word)
            # "self-attention" is looked up as the two words next to each other.
            if len(words) > 1:
                terms.append(f'all:"{" ".join(words)}"')
            elif words and words[0].lower() not in COMMON:
                terms.append(f"all:{words[0]}")
        if not terms:
            raise SourceError("empty")
        query = {
            "search_query": " AND ".join(terms[:20]),
            "start": 0,
            "max_results": top,
            "sortBy": "relevance",
            "sortOrder": "descending",
        }
    return f"https://{HOST}{PATH}?{urlencode(query)}"


# The answer

ATOM = "{http://www.w3.org/2005/Atom}"
ARXIV = "{http://arxiv.org/schemas/atom}"
SEARCH = "{http://a9.com/-/spec/opensearch/1.1/}"
MOST_ELEMENTS = 50_000
DEEPEST = 50
INVISIBLE = re.compile(
    "[\x00-\x08\x0e-\x1f\x7f-\x9f\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]"
)
# arXiv has no field for this. The reason stands in the comment, often in the abstract too.
WITHDRAWN = re.compile(
    r"\b(?:this|the present) (?:arxiv )?(?:paper|article|submission|manuscript|preprint)"
    r" (?:has been|has now been|was|is|is being) (?:temporarily )?withdrawn\b"
    r"|^\W*the (?:paper|article|submission|manuscript) (?:has been|was|is) withdrawn\b",
    re.IGNORECASE | re.MULTILINE,
)
WITHDRAWN_COMMENT = re.compile(
    r"^\W*(?:(?:paper|article|submission|manuscript|preprint) )?withdrawn"
    r"(?=\W*$|[.,;:(]| (?:by|due|because|as|since|for|from arxiv)\b)",
    re.IGNORECASE,
)


def _tree(data: bytes) -> Element:
    """XML without a DTD, so without entities of its own, and with a limit on its size."""
    if len(data) > MOST_BYTES:
        raise SourceError("size")
    parser = expat.ParserCreate(namespace_separator="}")
    builder = TreeBuilder()
    depth = count = 0

    def refuse(*_: object) -> int:
        raise SourceError("form")

    def name(text: str) -> str:
        return "{" + text if "}" in text else text

    def start(tag: str, attributes: dict[str, str]) -> None:
        nonlocal depth, count
        depth, count = depth + 1, count + 1
        if depth > DEEPEST or count > MOST_ELEMENTS:
            raise SourceError("form")
        builder.start(name(tag), {name(k): v for k, v in attributes.items()})

    def end(tag: str) -> None:
        nonlocal depth
        depth -= 1
        builder.end(name(tag))

    parser.StartDoctypeDeclHandler = refuse
    parser.EntityDeclHandler = refuse
    parser.ExternalEntityRefHandler = refuse
    parser.StartElementHandler = start
    parser.EndElementHandler = end
    parser.CharacterDataHandler = builder.data
    try:
        parser.Parse(data, True)
        root = builder.close()
    except SourceError:
        raise
    except (expat.ExpatError, ParseError, ValueError, AssertionError, LookupError):
        raise SourceError("form") from None
    if root.tag != ATOM + "feed":
        raise SourceError("form")
    return root


def _text(element: Element | None, most: int) -> str | None:
    if element is None:
        return None
    text = " ".join(INVISIBLE.sub("", "".join(element.itertext())).split())
    return text[:most] or None


def _day(text: str | None) -> date | None:
    try:
        return datetime.fromisoformat(text or "").date()
    except ValueError:
        return None


def _candidate(entry: Element) -> Candidate | None:
    address = _text(entry.find(ATOM + "id"), 300) or ""
    found = parse_arxiv_id(address) if ID_START.match(address) else None
    title = _text(entry.find(ATOM + "title"), 500)
    if not found or not title:
        return None
    names = [
        _text(a.find(ATOM + "name"), 200) for a in entry.findall(ATOM + "author")[:3000]
    ]
    abstract = _text(entry.find(ATOM + "summary"), 20_000)
    comment = _text(entry.find(ARXIV + "comment"), 2000)
    published = _day(_text(entry.find(ATOM + "published"), 40))
    version = f"v{found.version}" if found.version else ""
    return Candidate(
        title=title,
        authors=[n for n in names if n],
        abstract=abstract,
        arxiv_id=found.id,
        version=found.version,
        doi=parse_doi(_text(entry.find(ARXIV + "doi"), 300) or ""),
        year=published.year if published else None,
        published_on=published,
        updated_on=_day(_text(entry.find(ATOM + "updated"), 40)),
        venue=_text(entry.find(ARXIV + "journal_ref"), 500),
        # Built from the identifier, never copied from the answer.
        url=f"https://arxiv.org/abs/{found.id}{version}",
        publication_status="withdrawn"
        if WITHDRAWN.search(f"{comment or ''}\n{abstract or ''}")
        or WITHDRAWN_COMMENT.search(comment or "")
        else "current",
    )


def parse_feed(data: bytes) -> list[Candidate]:
    """The papers of an answer. An entry without identifier or title is left out."""
    entries = _tree(data).findall(ATOM + "entry")
    for entry in entries:
        # arXiv reports its errors as an entry of a normal answer.
        if "/api/errors" in (_text(entry.find(ATOM + "id"), 300) or ""):
            raise SourceError("query")
    found: dict[str, Candidate] = {}
    for entry in entries:
        candidate = _candidate(entry)
        if candidate:
            found.setdefault(candidate.arxiv_id, candidate)
    return list(found.values())[:MOST]


def parse_total(data: bytes) -> int | None:
    """How many papers match in all. Unknown is None, never 0."""
    text = _text(_tree(data).find(SEARCH + "totalResults"), 20) or ""
    return int(text) if re.fullmatch(r"\d{1,9}", text, re.ASCII) else None


# The fetch


@asynccontextmanager
async def _turn() -> AsyncIterator[None]:
    """One request at a time and one in three seconds, for all processes of this computer."""
    DATA.mkdir(parents=True, exist_ok=True)
    handle = os.open(DATA / "arxiv.lock", os.O_RDWR | os.O_CREAT, 0o600)
    try:
        ends = time.monotonic() + LONGEST_WAIT
        while True:
            try:
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                if time.monotonic() > ends:
                    raise SourceError("waiting") from None
                await asyncio.sleep(0.1)
        try:
            last = float(os.pread(handle, 40, 0) or 0)
        except ValueError:
            last = 0.0
        since = time.time() - last
        # A clock that was set back must not make the next search wait for days.
        if 0 <= since < PAUSE:
            await asyncio.sleep(PAUSE - since)
        try:
            yield
        finally:
            os.ftruncate(handle, 0)
            os.pwrite(handle, str(time.time()).encode(), 0)
    finally:
        os.close(handle)  # also gives the lock back


def _allowed(url: str) -> bool:
    try:
        parts = urlsplit(url)
        return (
            parts.scheme == "https"
            and parts.netloc == HOST  # no other port, no user name
            and parts.path == PATH
        )
    except ValueError:
        return False


async def _request(client: httpx.AsyncClient, url: str) -> bytes | str:
    """The body, or the address that the answer points to."""
    async with client.stream("GET", url) as answer:
        if answer.is_redirect:
            try:
                return urljoin(url, answer.headers.get("location", ""))
            except ValueError:
                raise SourceError("host") from None
        if answer.status_code in (429, 503):
            raise SourceError("busy")
        if answer.status_code == 400:
            raise SourceError("query")
        if answer.status_code != 200:
            raise SourceError("status")
        # A small compressed answer could unpack to far more than the limit in one step.
        if answer.headers.get("content-encoding", "identity") != "identity":
            raise SourceError("form")
        data = bytearray()
        async for part in answer.aiter_raw(65536):
            data += part
            if len(data) > MOST_BYTES:
                raise SourceError("size")
        return bytes(data)


async def fetch(url: str, transport: httpx.AsyncBaseTransport | None = None) -> bytes:
    """One search. `transport` is for tests, which never use the network."""
    async with httpx.AsyncClient(
        transport=transport,
        timeout=TIMEOUT,
        follow_redirects=False,
        trust_env=False,  # no proxy, and no password from a .netrc file
        headers={
            "User-Agent": "research-reader/1",
            "Accept": "application/atom+xml",
            "Accept-Encoding": "identity",
        },
    ) as client:
        left = float(TIMEOUT)
        for _ in range(REDIRECTS + 1):
            if not _allowed(url):
                raise SourceError("host")
            async with _turn():
                start = time.monotonic()
                try:
                    async with asyncio.timeout(left):
                        found = await _request(client, url)
                except (TimeoutError, httpx.TimeoutException):
                    raise SourceError("time") from None
                except httpx.HTTPError:
                    raise SourceError("offline") from None
                left -= time.monotonic() - start
            if isinstance(found, bytes):
                return found
            url = found
        raise SourceError("status")
