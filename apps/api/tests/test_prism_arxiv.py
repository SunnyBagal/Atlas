"""PRISM's arXiv reader. The answers are synthetic, in the form that the arXiv API manual
describes. No test uses the network."""

import asyncio
import sys
import time
from datetime import date
from itertools import pairwise
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest

from atlas.agents.prism import arxiv
from atlas.agents.prism.arxiv import ArxivId, SourceError

NAMES = 'xmlns="http://www.w3.org/2005/Atom" xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/" xmlns:arxiv="http://arxiv.org/schemas/atom"'


def feed(*entries, total="1"):
    return (
        f'<?xml version="1.0" encoding="utf-8"?>\n<feed {NAMES}><title>ArXiv Query</title>'
        f"<id>http://arxiv.org/api/synthetic</id><opensearch:totalResults>{total}</opensearch:totalResults>"
        f"{''.join(entries)}</feed>"
    ).encode()


def entry(
    id="http://arxiv.org/abs/2401.01234v2",
    title="A Synthetic\n  Paper",
    summary="  We study nothing\n  at all. ",
    more="",
    authors=("Ada Example", "Bo Sample"),
):
    who = "".join(f"<author><name>{a}</name></author>" for a in authors)
    return (
        f"<entry><id>{id}</id><updated>2024-02-03T10:00:00Z</updated><published>2023-12-31T23:00:00Z</published>"
        f"<title>{title}</title><summary>{summary}</summary>{who}{more}"
        '<link href="http://evil.invalid/" rel="alternate"/></entry>'
    )


def one(**fields):
    (found,) = arxiv.parse_feed(feed(entry(**fields)))
    return found


# Identifiers


@pytest.mark.parametrize(
    ("text", "doi"),
    [
        ("10.1000/ABC.def_1", "10.1000/abc.def_1"),
        ("https://doi.org/10.1000/x(1)%3C2%3E?a=b", "10.1000/x(1)<2>"),
        (
            "http://dx.doi.org/10.1529/biophysj.104.047340",
            "10.1529/biophysj.104.047340",
        ),
        (" DOI: 10.1000.10/123 ", "10.1000.10/123"),
        ("10.1000/", None),
        ("10.12/abc", None),
        ("11.1000/abc", None),
        ("10.1000/a b", None),
        ("10.1000/\u202eabc", None),
        ("https://evil.invalid/10.1000/abc", None),
        ("see 10.1000/abc", None),
        ("10.1000/" + "a" * 300, None),
        ("", None),
    ],
)
def test_doi(text, doi):
    assert arxiv.parse_doi(text) == doi


@pytest.mark.parametrize(
    ("text", "id", "version"),
    [
        ("2401.01234", "2401.01234", None),
        ("arXiv:2401.01234v12", "2401.01234", 12),
        ("https://arxiv.org/abs/2401.01234v2?x=1", "2401.01234", 2),
        ("https://www.arxiv.org/pdf/2401.01234v2.pdf", "2401.01234", 2),
        ("http://export.arxiv.org/abs/0706.0001", "0706.0001", None),
        ("1412.9999", "1412.9999", None),
        ("1501.00001", "1501.00001", None),
        ("hep-th/9901001v3", "hep-th/9901001", 3),
        ("math.GT/0309136", "math/0309136", None),
        ("arxiv: cs/0703001", "cs/0703001", None),
    ],
)
def test_arxiv_id(text, id, version):
    assert arxiv.parse_arxiv_id(text) == ArxivId(id, version)


@pytest.mark.parametrize(
    "text",
    [
        "1501.0001",  # five digits since 2015
        "1412.00001",
        "2413.00001",  # no month 13
        "2400.00001",
        "0703.0001",  # before the new form
        "cs/0704001",  # after the old form
        "hep-th/9013001",
        "2401.00000",
        "2401.01234v0",
        "2401.01234 v2",
        "\u0662\u0664\u0660\u0661.\u0660\u0661\u0662\u0663\u0664",
        "https://arxiv.org.evil.invalid/abs/2401.01234",
        "https://evil.invalid/abs/2401.01234",
        "12.5",
        "",
    ],
)
def test_no_arxiv_id(text):
    assert arxiv.parse_arxiv_id(text) is None


# The question


def asked(text, max=10):
    url = arxiv.build_query(text, max)
    assert arxiv._allowed(url)
    return {k: v[0] for k, v in parse_qs(urlsplit(url).query).items()}


def test_query():
    q = asked('the self-attention of models "long context"')
    assert q["search_query"] == (
        'all:"self attention" AND all:models AND all:"long context"'
    )
    assert q["max_results"] == "10" and q["sortBy"] == "relevance"
    assert asked("x", 999)["max_results"] == "25"
    assert asked("x", -1)["max_results"] == "1"
    assert asked("arXiv:2401.01234v2") == {
        "id_list": "2401.01234v2",
        "max_results": "1",
    }
    # Nothing that is typed becomes a field, an operator or another parameter.
    q = asked('au:smith) OR ti:x&id_list=1&max_results=9999#"')
    assert set(q) == {"search_query", "start", "max_results", "sortBy", "sortOrder"}
    assert q["max_results"] == "10"
    assert q["search_query"].startswith('all:"au smith" AND all:"ti x id list 1')
    assert " OR " not in q["search_query"]
    assert "%C3%BC" in arxiv.build_query("über", 1)
    for text in ("", '" "', "and the", "()&:"):
        with pytest.raises(SourceError, match="no words"):
            arxiv.build_query(text, 5)


# The answer


def test_feed():
    c = one(
        more="<arxiv:doi>10.1000/ABC</arxiv:doi><arxiv:journal_ref>J. Synth. 1 (2024)</arxiv:journal_ref>"
        "<arxiv:comment>9 pages</arxiv:comment>"
    )
    assert c == arxiv.Candidate(
        title="A Synthetic Paper",
        authors=["Ada Example", "Bo Sample"],
        abstract="We study nothing at all.",
        arxiv_id="2401.01234",
        version=2,
        doi="10.1000/abc",
        year=2023,
        published_on=date(2023, 12, 31),
        updated_on=date(2024, 2, 3),
        venue="J. Synth. 1 (2024)",
        url="https://arxiv.org/abs/2401.01234v2",
        publication_status="current",
    )
    c = one(id="http://arxiv.org/abs/hep-ex/0307015v1", authors=(), summary="")
    assert (c.arxiv_id, c.version) == ("hep-ex/0307015", 1)
    assert (c.authors, c.abstract, c.doi, c.venue) == ([], None, None, None)
    assert one(more="<arxiv:doi>not a doi</arxiv:doi>").doi is None
    assert one(title="a\u202e b\u200b").title == "a b"
    assert one(title="&lt;b&gt; <b>in</b>ner &#x3b1;").title == "<b> inner \u03b1"


def test_entries_without_identity_and_repeated_ones_are_left_out():
    found = arxiv.parse_feed(
        feed(
            entry(id="http://evil.invalid/abs/2401.01234"),
            entry(id="2401.01235"),
            entry(title=" "),
            entry(),
            entry(id="http://arxiv.org/abs/2401.01234v1"),
            *(entry(id=f"http://arxiv.org/abs/2402.{n:05}v1") for n in range(1, 40)),
        )
    )
    assert len(found) == arxiv.MOST and found[0].version == 2
    assert len({c.arxiv_id for c in found}) == len(found)
    assert arxiv.parse_feed(feed(total="0")) == []


@pytest.mark.parametrize(
    ("comment", "summary", "withdrawn"),
    [
        ("This paper has been withdrawn by the author due to an error", "x", True),
        ("9 pages. This submission has been withdrawn", "x", True),
        ("Withdrawn", "x", True),
        ("withdrawn by the authors", "x", True),
        ("Paper withdrawn.", "x", True),
        ("", "This article was temporarily withdrawn.", True),
        ("", "The paper has been withdrawn.", True),
        ("9 pages", "Withdrawn patients are studied.", False),
        ("Withdrawn drugs, 9 pages", "x", False),
        ("", "We show that the drug was withdrawn. The paper is long.", False),
        ("", "We study why this is withdrawn from markets.", False),
        ("not withdrawn", "x", False),
    ],
)
def test_withdrawn(comment, summary, withdrawn):
    c = one(summary=summary, more=f"<arxiv:comment>{comment}</arxiv:comment>")
    assert (c.publication_status == "withdrawn") is withdrawn


def test_errors_and_totals():
    error = entry(
        id="http://arxiv.org/api/errors#incorrect_id_format_for_1", title="Error"
    )
    with pytest.raises(SourceError, match="did not accept"):
        arxiv.parse_feed(feed(error))
    assert arxiv.parse_total(feed(total="1234")) == 1234
    assert arxiv.parse_total(feed(total="0")) == 0
    assert arxiv.parse_total(feed(total="many")) is None
    assert arxiv.parse_total(feed(total="")) is None


def test_hostile_xml():
    laughs = '<!DOCTYPE feed [<!ENTITY a "ha"><!ENTITY b "&a;&a;">]>'
    outside = '<!DOCTYPE feed [<!ENTITY a SYSTEM "file:///etc/hosts">]>'
    good = feed(entry(title="&a;")).decode().split("\n", 1)[1]
    deep = "<a>" * 99 + "</a>" * 99
    for data in (
        b"",
        b"<html></html>",
        b"{}",
        feed(entry())[:-9],
        (laughs + good).encode(),
        (outside + good).encode(),
        f'<!DOCTYPE feed SYSTEM "http://evil.invalid/x.dtd">{good}'.encode(),
        good.encode(),  # an entity that nobody defined
        feed(deep),
        feed("<a/>" * 60_000),
        b'<?xml version="1.0" encoding="no-such"?><feed/>',
        feed(entry()).replace(b"utf-8", b"utf-16"),
        feed(entry(title="\x01")),
    ):
        with pytest.raises(SourceError) as found:
            arxiv.parse_feed(data)
        assert found.value.reason == arxiv.REASONS["form"], data[:60]
    with pytest.raises(SourceError, match="2 MB"):
        arxiv.parse_feed(feed(entry(summary="a" * 2_000_000)))


# The fetch


def reply(body, **headers):
    return httpx.Response(200, headers=headers, stream=httpx.ByteStream(body))


@pytest.fixture
def quick(tmp_path, monkeypatch):
    monkeypatch.setattr(arxiv, "DATA", tmp_path)
    monkeypatch.setattr(arxiv, "PAUSE", 0.05)
    return monkeypatch


async def answered(answer, url=None):
    """Fetches from a stand-in for arXiv. Returns the body and the requests."""
    seen = []

    async def handle(request):
        seen.append(request)
        found = answer(request) if callable(answer) else answer
        return await found if asyncio.iscoroutine(found) else found

    url = url or arxiv.build_query("synthetic", 5)
    return await arxiv.fetch(url, httpx.MockTransport(handle)), seen


async def code(answer, url=None):
    with pytest.raises(SourceError) as found:
        await answered(answer, url)
    return next(k for k, v in arxiv.REASONS.items() if v == found.value.reason)


async def test_fetch_sends_only_the_query(quick):
    options = {}

    class Client(httpx.AsyncClient):
        def __init__(self, **given):
            options.update(given)
            super().__init__(**given)

    quick.setattr(arxiv.httpx, "AsyncClient", Client)
    data, (request,) = await answered(reply(feed(entry())))
    assert arxiv.parse_feed(data)[0].arxiv_id == "2401.01234"
    assert request.method == "GET" and request.url.host == arxiv.HOST
    assert request.url.scheme == "https" and not request.content
    assert set(request.headers) == {
        "host",
        "user-agent",
        "accept",
        "accept-encoding",
        "connection",
    }
    # No proxy of this computer, no stored password, no redirect without a check.
    assert options["trust_env"] is False and options["follow_redirects"] is False
    assert request.headers["user-agent"] == "research-reader/1"


async def test_fetch_refuses(quick):
    def to(place):
        return httpx.Response(302, headers={"location": place})

    for place in (
        "https://evil.invalid/api/query",
        "http://export.arxiv.org/api/query?a",
        "https://export.arxiv.org:8443/api/query",
        "https://a@export.arxiv.org/api/query",
        "https://export.arxiv.org/other",
        "//evil.invalid/api/query",
        "http://127.0.0.1:8000/api/query",
        "file:///etc/hosts",
        "https://[",
        "",
    ):
        seen: list[str] = []

        def once(request, place=place, seen=seen):
            seen.append(request)
            return to(place)

        found = await code(once)
        assert found == ("host" if place else "status"), place
        assert len(seen) == (1 if place else 3)
    assert await code(None, "https://evil.invalid/api/query") == "host"
    assert await code(reply(b"a" * 2_000_001)) == "size"
    assert await code(httpx.Response(429)) == "busy"
    assert await code(httpx.Response(503)) == "busy"
    assert await code(httpx.Response(400)) == "query"
    assert await code(httpx.Response(500)) == "status"
    assert (
        await code(
            httpx.Response(
                200, headers={"content-encoding": "gzip"}, stream=httpx.ByteStream(b"x")
            )
        )
        == "form"
    )

    def offline(request):
        raise httpx.ConnectError("private detail")

    assert await code(offline) == "offline"

    async def slow(request):
        await asyncio.sleep(5)

    quick.setattr(arxiv, "TIMEOUT", 0.1)
    assert await code(slow) == "time"


async def test_a_redirect_on_the_same_host_is_followed_after_the_pause(quick):
    times = []

    def answer(request):
        times.append(time.monotonic())
        if len(times) == 1:
            return httpx.Response(301, headers={"location": "/api/query?a=1"})
        return reply(b"ok")

    data, seen = await answered(answer)
    assert data == b"ok" and str(seen[1].url).endswith("/api/query?a=1")
    assert times[1] - times[0] >= 0.05


async def test_one_request_in_three_seconds(tmp_path, monkeypatch):
    """Two processes and this one share the turn. The real pause is used once."""
    assert arxiv.PAUSE == 3
    monkeypatch.setattr(arxiv, "DATA", tmp_path)
    program = """
import asyncio, sys, time
from pathlib import Path
from atlas.agents.prism import arxiv
arxiv.DATA, arxiv.PAUSE = Path(sys.argv[1]), 0.4
async def main():
    for _ in range(2):
        async with arxiv._turn():
            print(time.time(), flush=True)
            await asyncio.sleep(0.05)
            print(time.time(), flush=True)
asyncio.run(main())
"""
    command = [sys.executable, "-c", program, str(tmp_path)]
    runs = [
        await asyncio.create_subprocess_exec(*command, stdout=asyncio.subprocess.PIPE)
        for _ in range(2)
    ]
    turns: list[tuple[float, float]] = []
    for run in runs:
        out, _ = await asyncio.wait_for(run.communicate(), 30)
        assert run.returncode == 0
        times = [float(t) for t in out.split()]
        turns += zip(times[::2], times[1::2], strict=True)
    turns.sort()
    assert len(turns) == 4
    for (_, ended), (began, _) in pairwise(turns):
        assert began - ended >= 0.39
    last = turns[-1][1]
    async with arxiv._turn():
        assert time.time() - last >= 2.9


async def test_waiting_ends_and_a_wrong_clock_does_not_block(quick, tmp_path):
    quick.setattr(arxiv, "LONGEST_WAIT", 0.2)
    async with arxiv._turn():
        assert await code(httpx.Response(200)) == "waiting"
    for content in ("99999999999", "nonsense", ""):
        (tmp_path / "arxiv.lock").write_text(content)
        start = time.monotonic()
        await answered(reply(b"ok"))
        assert time.monotonic() - start < 1
    # A failed request counts as a request too.
    quick.setattr(arxiv, "PAUSE", 0.5)
    assert await code(httpx.Response(500)) == "status"
    start = time.monotonic()
    await answered(reply(b"ok"))
    assert time.monotonic() - start >= 0.49
