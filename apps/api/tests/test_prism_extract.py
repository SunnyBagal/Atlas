"""PRISM's PDF reader. Every file is built here, byte by byte; all text is synthetic."""

import asyncio
import io
import json
import os
import random
import socket
import time
import zlib
from dataclasses import asdict

import pytest
from pypdf import PdfWriter

from atlas.agents.forge.sandbox import SANDBOX
from atlas.agents.prism import extract as reader
from atlas.agents.prism import extract_child as child
from atlas.agents.prism.extract import Unreadable, extract

sandboxed = pytest.mark.skipif(not SANDBOX.exists(), reason="macOS only")
CATALOG = "<</Type/Catalog/Pages 2 0 R>>"


def stream(data, more=""):
    data = data.encode("latin-1") if isinstance(data, str) else data
    return f"<<{more}/Length {len(data)}>>stream\n".encode() + data + b"\nendstream"


def pdf(objects, trailer="", end=b"%%EOF\n"):
    """Objects 1, 2, ... with a correct cross-reference table."""
    out, places = bytearray(b"%PDF-1.7\n"), []
    for n, o in enumerate(objects, 1):
        places.append(len(out))
        out += f"{n} 0 obj\n".encode()
        out += (o if isinstance(o, bytes) else o.encode("latin-1")) + b"\nendobj\n"
    start = len(out)
    out += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode()
    out += b"".join(f"{p:010} 00000 n \n".encode() for p in places)
    out += f"trailer\n<</Size {len(objects) + 1}/Root 1 0 R{trailer}>>\nstartxref\n{start}\n".encode()
    return bytes(out + end)


def text_at(lines):
    """(x, y, size, font, text) as page content. Font 1 is plain and 2 is bold."""
    return "".join(
        f"BT /F{font} {size} Tf 1 0 0 1 {x} {y} Tm ({text}) Tj ET\n"
        for x, y, size, font, text in lines
    )


FONTS = (
    "<</Font<</F1<</Type/Font/Subtype/Type1/BaseFont/Helvetica"
    "/Encoding<</Type/Encoding/BaseEncoding/WinAnsiEncoding/Differences[1/fi/ffl]>>>>"
    "/F2<</Type/Font/Subtype/Type1/BaseFont/Helvetica-Bold>>"
    "/F3<</Type/Font/Subtype/Type1/BaseFont/Odd/FirstChar 1/LastChar 2/Widths[500 500]>>>>>>"
)


def document(pages, catalog=CATALOG, trailer="", extra=(), compress=False):
    """A plain document. `pages` holds page contents; `extra` follows the pages."""
    n = len(pages)
    kids = " ".join(f"{3 + 2 * i} 0 R" for i in range(n))
    objects = [catalog, f"<</Type/Pages/Count {n}/Kids[{kids}]>>"]
    for i, content in enumerate(pages):
        objects.append(
            f"<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources{FONTS}/Contents {4 + 2 * i} 0 R>>"
        )
        raw = content.encode("latin-1") if isinstance(content, str) else content
        objects.append(
            stream(zlib.compress(raw), "/Filter/FlateDecode")
            if compress
            else stream(raw)
        )
    return pdf([*objects, *extra], trailer)


def column(text, x=72, top=720, size=10, lead=12):
    return [(x, top - lead * i, size, 1, t) for i, t in enumerate(text)]


ONE = text_at(column(["We trained a small model on synthetic data."]))


async def read(tmp_path, data):
    path = tmp_path / "paper.pdf"
    path.write_bytes(data)
    return await extract(path)


async def reason(tmp_path, data):
    with pytest.raises(Unreadable) as found:
        await read(tmp_path, data)
    assert found.value.reason in reader.REASONS.values()
    return next(k for k, v in reader.REASONS.items() if v == found.value.reason)


# Passages


@sandboxed
async def test_a_paper_becomes_passages(tmp_path):
    first = text_at(
        [
            (150, 740, 16, 2, "A Synthetic Paper"),
            (72, 700, 12, 2, "Abstract"),
            *column(["We study exam-", "ples with self-", "attention."], top=680),
            (72, 620, 12, 2, "1 Introduction"),
            *column(["The \\001rst model was o\\002ine for 10-", "20 days."], top=600),
            (90, 576, 10, 1, "A second paragraph starts"),
            (72, 564, 10, 1, "with an indent. It uses self-attention."),
            (300, 40, 10, 1, "1"),
        ]
    )
    second = text_at(
        [
            (72, 700, 12, 2, "2.1 Data"),
            *column(["Table 1 is below"], top=680),
            *[(72, 640 - 20 * i, 10, 1, f"row {i}") for i in range(3)],
            *[(140, 640 - 20 * i, 10, 1, f"{i}.5 ms") for i in range(3)],
            (72, 500, 12, 2, "References"),
            (300, 40, 10, 1, "2"),
        ]
    )
    data = document(
        [first, second, ""],
        trailer="/Info<</Title(A Synthetic Paper: Details)>>",
        compress=True,
    )
    e = await read(tmp_path, data)
    assert (e.pages, e.empty_pages, e.warnings) == (3, [3], [])
    assert e.title == "A Synthetic Paper: Details"
    assert [p.position for p in e.passages] == list(range(1, len(e.passages) + 1))
    found = [(p.page, p.section, p.text) for p in e.passages]
    assert found[:4] == [
        (1, None, "A Synthetic Paper"),
        (1, "Abstract", "We study examples with self-attention."),
        (1, "1 Introduction", "The first model was offline for 10-20 days."),
        (
            1,
            "1 Introduction",
            "A second paragraph starts with an indent. It uses self-attention.",
        ),
    ]
    assert {(p, s) for p, s, _ in found[4:-1]} == {(2, "2.1 Data")}
    table = " ".join(t for *_, t in found[4:-1])
    assert all(f"row {i}" in table and f"{i}.5 ms" in table for i in range(3))
    # A heading without text below it is not lost.
    assert found[-1] == (2, "References", "References")
    assert await read(tmp_path, data) == e


def line(text, y, x=72.0, size=10.0, bold=False, page=1):
    return child.Line(page, text, x, y, size, bold)


@pytest.mark.parametrize(
    ("before", "after", "known", "result"),
    [
        ("exam-", "ple", set(), "example"),
        ("exam\u00ad", "ple", set(), "example"),
        ("self-", "attention", {"self-attention"}, "self-attention"),
        ("state-of-the-", "art", set(), "state-of-the-art"),
        ("COVID-", "19", set(), "COVID-19"),
        ("10\u2013", "20 ms", set(), "10\u201320 ms"),
        ("New-", "York", set(), "New-York"),
        ("we saw -", "nothing", set(), "we saw - nothing"),
        ("one", "two", set(), "one two"),
    ],
)
def test_line_ends(before, after, known, result):
    assert child.join(before, after, known) == result


def test_text_is_cleaned_without_changing_numbers():
    assert (
        child.clean("10\u00b2 \ufb01\ufb04 \u00bd\n\t x\u200b")
        == "10\u00b2 fiffl \u00bd x"
    )
    assert child.clean("a\x8cle \x00 \ud800") == "a\ufffdle \ufffd \ufffd"
    assert child.clean("safe\u202e text\u2066") == "safe text"


def test_columns_sections_and_page_numbers():
    lines = [
        line("The left column ends in the middle of", 100),
        line("a sentence that goes on here.", 700, x=320),
        line("The right column ends with a sentence.", 688, x=320),
        line("7", 30, x=300),
        line("Another page begins.", 700, page=2),
        line("8", 30, x=300, page=2),
    ]
    found = child.passages(lines)
    assert [p["text"] for p in found] == [
        "The left column ends in the middle of a sentence that goes on here. The right column ends with a sentence.",
        "Another page begins.",
    ]
    lone = [line("A page with one number.", 700), line("42", 600)]
    assert "42" in " ".join(p["text"] for p in child.passages(lone))


@pytest.mark.parametrize(
    ("text", "bold", "size", "heading"),
    [
        ("A Synthetic Paper", True, 16, False),
        ("B. Data", True, 10, True),
        ("I think so", True, 12, False),
        ("IV. Results", False, 10, True),
        ("Introduction", False, 10, True),
        ("4 EXPERIMENTS", False, 10, True),
        ("3.2. Training setup", True, 10, True),
        ("3.2 Training setup", False, 12, True),
        ("A.1 More tables", True, 10, True),
        ("3.2 Training setup", False, 10, False),
        ("3 models were trained.", True, 10, False),
        ("results", False, 10, False),
        ("1 Introduction . . . . . . . 4", True, 12, False),
        ("Important words in bold", True, 10, False),
        ("2017 was a good year for this", True, 12, False),
    ],
)
def test_headings(text, bold, size, heading):
    assert child.is_heading(line(text, 1, size=size, bold=bold), 10) is heading


def test_nothing_is_lost_and_long_paragraphs_are_cut_at_sentences():
    rng = random.Random(406)
    for _ in range(300):
        words = [f"w{n}" for n in range(rng.randint(1, 60))]
        lines: list[child.Line] = []
        y = 700.0
        for w in words:
            y -= rng.choice([0, 5, 12, 12, 12, 30, -300])
            text = w + rng.choice(["", ".", ",", ":"])
            size = rng.choice([8.0, 10.0, 10.0, 12.0])
            at = rng.choice([72.0, 90.0, 320.0])
            page = 1 + len(lines) // 20
            lines.append(line(text, y, at, size, rng.random() < 0.2, page))
        text = " ".join(p["text"] for p in child.passages(lines))
        assert [w.strip(".,:") for w in text.split()] == words
    long = " ".join(f"Sentence number {n} is here." for n in range(900))
    parts = child.split(long)
    assert " ".join(parts) == long
    assert all(len(p) <= child.MOST_PASSAGE and p.endswith(".") for p in parts)
    assert "".join(child.split("x" * 10_000)) == "x" * 10_000


# Hostile files


def locked(data):
    """A file that every reader can open, but whose owner restricted it."""
    writer = PdfWriter(clone_from=io.BytesIO(data))
    writer.encrypt("", "owner", algorithm="RC4-128")
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()


@sandboxed
async def test_files_that_are_refused(tmp_path):
    good = document([ONE])
    image = "/Type/XObject/Subtype/Image/Width 1/Height 1/ColorSpace/DeviceGray/BitsPerComponent 8"
    cases = {
        "not a pdf": (b"<html>%PDF</html>" * 99, "type"),
        "empty": (b"", "type"),
        "a picture": (b"\x89PNG\r\n\x1a\n" + bytes(3000), "type"),
        "cut off": (good[: len(good) // 2], "broken"),
        "cut in the table": (good[:-40], "broken"),
        "without its last line": (good[:-6], "broken"),
        # The older revision is whole. Reading it would hide that the newer one is cut.
        "a cut newer revision": (good + b"4 0 obj\n" + b"x" * 5000, "broken"),
        "encrypted without a password": (locked(good), "encrypted"),
        "only the first line": (b"%PDF-1.7\n%%EOF\n", "broken"),
        "noise": (
            b"%PDF-1.7\n" + random.Random(1).randbytes(9000) + b"%%EOF",
            "broken",
        ),
        "no pages": (pdf([CATALOG, "<</Type/Pages/Count 0/Kids[]>>"]), "broken"),
        "image only": (
            document(["q 9 0 0 9 0 0 cm /I Do Q"], extra=[stream(b"\0", image)]),
            "no_text",
        ),
        "encrypted": (
            document(
                [ONE],
                trailer="/ID[<00><00>]/Encrypt<</Filter/Standard/V 1/R 2/P -4/O<"
                + "00" * 32
                + ">/U<"
                + "00" * 32
                + ">>>",
            ),
            "encrypted",
        ),
        "encrypted in a new way": (
            document([ONE], trailer="/Encrypt<</Filter/Other/V 9>>"),
            "encrypted",
        ),
        "a page tree that contains itself": (
            pdf([CATALOG, "<</Type/Pages/Count 9/Kids[2 0 R]>>"]),
            "broken",
        ),
        "a page tree in a ring": (
            pdf(
                [
                    CATALOG,
                    "<</Type/Pages/Count 9/Kids[3 0 R]>>",
                    "<</Type/Pages/Count 9/Kids[4 0 R]>>",
                    "<</Type/Pages/Count 9/Kids[2 0 R]>>",
                ]
            ),
            "broken",
        ),
        "a very deep page tree": (
            pdf(
                [CATALOG]
                + [f"<</Type/Pages/Count 1/Kids[{n} 0 R]>>" for n in range(3, 2000)]
                + ["<</Type/Page>>"]
            ),
            "large",
        ),
        "1,001 pages": (
            pdf(
                [
                    CATALOG,
                    "<</Type/Pages/Count 1/Kids[" + "3 0 R " * 1001 + "]>>",
                    "<</Type/Page/Parent 2 0 R/MediaBox[0 0 9 9]>>",
                ]
            ),
            "pages",
        ),
        "a lie about the number of pages": (
            pdf([CATALOG, "<</Type/Pages/Count 999999999/Kids[]>>"]),
            "broken",
        ),
        "deep nesting": (
            pdf([CATALOG, "[" * 60_000 + "]" * 60_000]),
            "broken",
        ),
    }
    names = list(cases)
    for i in range(0, len(names), 4):  # a few processes at once, not all
        group = names[i : i + 4]
        for name in group:
            (tmp_path / name.replace(",", "")).mkdir()
        got = await asyncio.gather(
            *(reason(tmp_path / n.replace(",", ""), cases[n][0]) for n in group)
        )
        assert dict(zip(group, got, strict=True)) == {n: cases[n][1] for n in group}


@sandboxed
async def test_bombs_end_within_the_limits(tmp_path, monkeypatch):
    monkeypatch.setattr(reader, "TIMEOUT", 6)
    begin, piece = b"BT /F1 9 Tf 1 0 0 1 9 9 Tm ", b"(aaaaaaaaaaaaaaaa) Tj\n"
    once = zlib.compress(begin + piece * 5_000_000, 9)
    many = zlib.compress(begin + piece * 900_000, 9)
    twice = zlib.compress(zlib.compress(bytes(100_000_000), 9), 9)
    head = [CATALOG, "<</Type/Pages/Count 1/Kids[3 0 R]>>"]
    page = "<</Type/Page/Parent 2 0 R/MediaBox[0 0 9 9]/Contents 4 0 R/Resources{}>>"
    form = (
        "/Type/XObject/Subtype/Form/BBox[0 0 9 9]/Resources<</XObject<</X{} {} 0 R>>>>"
    )
    forms = [  # ten forms that each draw the next one ten times
        stream(f"/X{n + 1} Do " * 10 if n < 9 else "", form.format(n + 1, n + 6))
        for n in range(10)
    ]
    bombs = {
        "large": [page.format(FONTS), stream(once, "/Filter/FlateDecode")],
        "large ": [
            page.format(FONTS),
            stream(twice, "/Filter[/FlateDecode/FlateDecode]"),
        ],
        "no_text": [page.format("<</XObject<</X0 5 0 R>>>>"), stream("/X0 Do"), *forms],
        "time": [
            page.format(FONTS),
            stream(many, "/Filter/FlateDecode"),
        ],
    }
    files = {name: pdf([*head, *objects]) for name, objects in bombs.items()}
    assert all(len(data) < 500_000 for data in files.values())
    start = time.monotonic()
    for name in files:
        (tmp_path / name).mkdir()
    found = await asyncio.gather(*(reason(tmp_path / n, d) for n, d in files.items()))
    assert found == [name.strip() for name in files]
    assert time.monotonic() - start < 12


@sandboxed
async def test_time_memory_and_output_are_limited(tmp_path, monkeypatch):
    real = (reader.Path(reader.__file__).with_name("extract_child.py")).read_text()
    source = {"code": ""}
    monkeypatch.setattr(reader.Path, "read_bytes", lambda self: source["code"].encode())
    monkeypatch.setattr(reader, "TIMEOUT", 3)

    async def run(body):
        # Instead of reading, the child does the worst that the sandbox lets it do.
        body = "".join(f"    {part}\n" for part in body.splitlines())
        source["code"] = real.replace(
            '\n\nif __name__ == "__main__":',
            f'\n\ndef read(data):\n{body}\n\nif __name__ == "__main__":',
        )
        return await reason(tmp_path, document([ONE]))

    assert await run("while True: pass") == "time"
    assert await run("import time; time.sleep(9)") == "time"
    assert (
        await run(
            "x = [bytearray(50_000_000) for _ in range(60)]\nwhile x: x[0][0] += 0"
        )
        == "memory"
    )
    assert await run("return {'title': 'x' * 30_000_000}") == "large"
    assert await run("import os; os._exit(0)") == "failed"
    assert await run("return {'pages': 1}") == "failed"
    assert await run("return [1]") == "failed"
    answer = {"pages": 1, "empty_pages": [], "title": None, "warnings": []}
    for passage in (
        {"page": 2, "section": None, "position": 1, "text": "a"},
        {"page": 1, "section": None, "position": 2, "text": "a"},
        {"page": 1, "section": 5, "position": 1, "text": "a"},
        {"page": 1, "section": None, "position": 1, "text": "a\0"},
        {"page": 1, "section": None, "position": 1, "text": " "},
    ):
        assert await run(f"return {answer | {'passages': [passage]}!r}") == "failed"
    assert await run(f"return {answer | {'passages': []}!r}") == "failed"

    # No network, no files, no other programs.
    server = socket.socket()
    server.bind(("127.0.0.1", 0))
    server.listen()
    port = server.getsockname()[1]
    mark = tmp_path / "mark"
    mark.write_text("private")
    tries = {
        "network": f"import socket; socket.create_connection(('127.0.0.1', {port}), 1)",
        "reading": f"open({str(mark)!r}).read()",
        "home": "import os; os.listdir('/Users')",
        "writing": f"open({str(tmp_path / 'new')!r}, 'w')",
        "writing in its folder": "import os\nwith open(os.environ['TMPDIR'] + '/a', 'w') as f: f.write('x')",
        "programs": "import subprocess; subprocess.run(['/bin/echo'])",
        "fork": "import os; os.fork()",
    }
    for name, body in tries.items():
        tried = "\n".join(f"    {part}" for part in body.splitlines())
        code = f"try:\n{tried}\nexcept (OSError, ValueError): raise Stop('encrypted')\nraise Stop('type')"
        # The signal for a file that grows is ignored, so the write itself must fail.
        if "folder" in name:
            code = (
                "import signal; signal.signal(signal.SIGXFSZ, signal.SIG_IGN)\n" + code
            )
        assert await run(code) == "encrypted", name
    server.settimeout(0.1)
    with pytest.raises(TimeoutError):
        server.accept()
    server.close()
    assert not (tmp_path / "new").exists()


@sandboxed
async def test_nothing_in_the_file_runs_or_is_fetched(tmp_path):
    server = socket.socket()
    server.bind(("127.0.0.1", 0))
    server.listen()
    url = f"http://127.0.0.1:{server.getsockname()[1]}/x"
    mark = tmp_path / "outside.txt"
    mark.write_text("BT /F1 9 Tf (outside) Tj ET")
    script = "<</S/JavaScript/JS(app.launchURL\\('" + url + "'\\))>>"
    catalog = (
        f"<</Type/Catalog/Pages 2 0 R/OpenAction{script}/AA<</WC{script}>>"
        f"/Names<</JavaScript<</Names[(a){script}]>>/EmbeddedFiles<</Names[(a)<</F(a.exe)/EF<</F 9 0 R>>>>]>>>>>>"
    )
    data = document([ONE], catalog=catalog).replace(
        b"/MediaBox[0 0 612 792]",
        f"/Annots[<</Subtype/Link/A<</S/URI/URI({url})>>>><</Subtype/Link/A<</S/Launch/F(/bin/sh)>>>>]/MediaBox[0 0 612 792]".encode(),
    )
    e = await read(tmp_path, data)
    assert [p.text for p in e.passages] == [
        "We trained a small model on synthetic data."
    ]
    assert e.warnings == ["The PDF contains scripts or attachments. They were ignored."]
    # Page content that lies in another file is not read.
    outside = pdf(
        [
            CATALOG,
            "<</Type/Pages/Count 1/Kids[3 0 R]>>",
            f"<</Type/Page/Parent 2 0 R/MediaBox[0 0 9 9]/Resources{FONTS}/Contents 4 0 R>>",
            stream("", f"/F({mark})"),
        ]
    )
    assert await reason(tmp_path, outside) == "no_text"
    linked = pdf(
        [
            CATALOG,
            "<</Type/Pages/Count 1/Kids[3 0 R]>>",
            f"<</Type/Page/Parent 2 0 R/MediaBox[0 0 9 9]/Resources{FONTS}/Contents 4 0 R>>",
            stream(ONE, f"/FFilter/FlateDecode/F<</FS/URL/F({url})>>"),
        ]
    )
    await read(tmp_path, linked)
    server.settimeout(0.1)
    with pytest.raises(TimeoutError):
        server.accept()
    server.close()


@sandboxed
async def test_damage_is_named_and_the_rest_is_kept(tmp_path):
    bad = document([ONE, ONE, ONE], compress=True)
    at = bad.index(b"stream\n", bad.index(b"6 0 obj")) + 7
    bad = bad[:at] + b"\xff" * 20 + bad[at + 20 :]
    e = await read(tmp_path, bad)
    assert e.pages == 3 and e.empty_pages == [2]
    assert [p.page for p in e.passages] == [1, 3]
    assert e.warnings == ["Page 2 could not be read."]
    # A page that unpacks to too much is named as well, and an empty one is not.
    bomb = zlib.compress(zlib.compress(bytes(100_000_000), 9), 9)
    data = document([ONE, "MARK", ""]).replace(
        stream("MARK"), stream(bomb, "/Filter[/FlateDecode/FlateDecode]")
    )
    e = await read(tmp_path, data)
    assert e.empty_pages == [2, 3] and e.warnings == ["Page 2 could not be read."]
    odd = "BT /F3 10 Tf 1 0 0 1 72 700 Tm (a \\001le) Tj ET"
    e = await read(tmp_path, document([ONE, odd]))
    assert e.passages[1].text == "a \ufffdle"
    assert e.warnings == [
        "Page 2: some characters could not be decoded and show as \ufffd."
    ]
    for title, shown in (
        ("Microsoft Word - a.doc", None),
        ("untitled", None),
        ("", None),
        ("Real title", "Real title"),
    ):
        e = await read(tmp_path, document([ONE], trailer=f"/Info<</Title({title})>>"))
        assert e.title == shown
    json.dumps(asdict(e))


async def test_files_that_are_never_opened(tmp_path, monkeypatch):
    with pytest.raises(Unreadable, match="missing"):
        await extract(tmp_path / "none.pdf")
    with pytest.raises(Unreadable, match="missing"):
        await extract(tmp_path)
    monkeypatch.setattr(reader, "MOST_BYTES", 10)
    with pytest.raises(Unreadable, match="30 MB"):
        await read(tmp_path, document([ONE]))
    monkeypatch.undo()
    monkeypatch.setattr(reader, "SANDBOX", tmp_path / "no-sandbox")
    monkeypatch.setattr(reader, "limited", None)
    with pytest.raises(Unreadable, match="safely"):
        await read(tmp_path, document([ONE]))


@pytest.mark.parametrize("kind", ["link", "device", "pipe", "folder"])
async def test_only_a_regular_file_is_opened(tmp_path, kind):
    path = tmp_path / "paper.pdf"
    if kind == "link":
        (tmp_path / "other.pdf").write_bytes(b"%PDF-1.4\n%%EOF")
        path.symlink_to(tmp_path / "other.pdf")
    elif kind == "device":
        path.symlink_to("/dev/zero")
    elif kind == "pipe":
        os.mkfifo(path)
    else:
        path.mkdir()
    with pytest.raises(Unreadable) as error:
        await asyncio.wait_for(extract(path), 5)
    assert error.value.reason == reader.REASONS["missing"]
