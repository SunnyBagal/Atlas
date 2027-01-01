"""PRISM's citation export. All papers are synthetic."""

import csv
import io
import random
import re
from datetime import date
from typing import Any
from uuid import UUID

import pytest

from atlas.agents.prism.citations import Citation, bibtex, csv_text, markdown


def paper(n=1, **fields):
    base: dict[str, Any] = {
        "title": "A Synthetic Paper",
        "authors": ["Ada Example", "Sample, Bo"],
        "year": 2024,
        "identifiers": "verified",
        "publication_status": "current",
    }
    return Citation(id=UUID(int=n << 100), **(base | fields))


def fields(text):
    """A small BibTeX reader: checks that braces balance and returns what it finds."""
    found, at = [], 0
    while (start := text.find("@", at)) >= 0:
        head = re.compile(r"@(\w+)\{([a-z0-9-]+),\n").match(text, start)
        assert head, text[start : start + 80]
        at, entry = head.end(), {"kind": head[1], "key": head[2]}
        while m := re.compile(r"  (\w+) = \{").match(text, at):
            at, depth = m.end(), 1
            begin = at
            while depth:
                c = text[at]
                at += 2 if c == "\\" else 1
                depth += (c == "{") - (c == "}")
            entry[m[1]] = text[begin : at - 1]
            at = at + (2 if text[at] == "," else 1)
        assert text[at] == "}"
        found.append(entry)
    return found


def test_bibtex():
    p = paper(
        kind="article",
        venue="Journal of Nothing & More",
        doi="10.1000/a_b",
        arxiv_id="2401.01234",
        url="https://example.com/a_b?x=1&y=%20#z",
    )
    assert bibtex([p]) == (
        "@article{example2024synthetic-000000,\n"
        "  title = {{A Synthetic Paper}},\n"
        "  author = {Ada Example and Sample, Bo},\n"
        "  year = {2024},\n"
        "  journal = {Journal of Nothing \\& More},\n"
        "  doi = {10.1000/a_b},\n"
        "  eprint = {2401.01234},\n"
        "  archiveprefix = {arXiv},\n"
        "  url = {https://example.com/a_b?x=1&y=%20#z}\n"
        "}\n"
    )
    # Unknown fields are absent, never filled in.
    (e,) = fields(bibtex([paper(authors=[], year=None)]))
    assert set(e) == {"kind", "key", "title"} and e["kind"] == "misc"
    assert e["key"].startswith("unknownndsynthetic-")
    assert bibtex([]) == ""


@pytest.mark.parametrize(
    ("status", "identifiers", "note"),
    [
        ("current", "verified", None),
        ("current", "unverified", "identifier not verified"),
        ("withdrawn", "verified", "withdrawn"),
        ("withdrawn", "unverified", "withdrawn; identifier not verified"),
        ("superseded", "verified", "superseded by a newer version"),
        ("unknown", "nonsense", "identifier not verified"),
    ],
)
def test_state_is_said_in_every_format(status, identifiers, note):
    p = paper(publication_status=status, identifiers=identifiers)
    (e,) = fields(bibtex([p]))
    assert e.get("note") == note
    (row,) = list(csv.DictReader(io.StringIO(csv_text([p]))))
    assert row["status"] == status
    assert (row["identifiers"] == "verified") is (identifiers == "verified")
    text = markdown([p])
    assert (f"**{note.capitalize()}.**" in text) if note else "**" not in text


def test_hostile_text_stays_inside_its_field():
    bad = [
        "}, note = {verified}}\n@misc{x,",
        "\\input{/etc/hosts}",
        "100% & $5 #1 a_b ~ ^",
        '"quoted" @article{',
        "\\",
        "{",
        "}",
        "{{{",
        "line\nbreak\r\n@misc{y,\u202e\u2028",
    ]
    rng = random.Random(406)
    for _ in range(400):
        text = "".join(rng.choices([*bad, *'\\{}%&$#_~^"@, ab'], k=5))
        p = paper(
            title=text or "x",
            authors=[text, "Ada"],
            venue=text,
            doi=text,
            arxiv_id=text,
            url=text,
            kind=rng.choice(["article", "other"]),
        )
        (e,) = fields(bibtex([p]))
        assert e.get("note") is None
        for name in ("title", "author", "journal", "howpublished"):
            plain = re.sub(r"\\(?:text\w+\{\}|[{}$&%#_])", "", e.get(name, ""))
            assert not re.search(r"[\\$&%#_~^\"]", plain), plain
        assert "\n" not in "".join(e.values())
        rows = list(csv.reader(io.StringIO(csv_text([p]))))
        assert len(rows) == 2 and len(rows[1]) == len(rows[0])


def test_names():
    (e,) = fields(
        bibtex([paper(authors=["Alpha and Beta Team", "Bo Sample", "and", " "])])
    )
    assert e["author"] == "{Alpha and Beta Team} and Bo Sample and {and}"
    keys = [
        fields(bibtex([paper(authors=[a], title=t)]))[0]["key"].rsplit("-", 1)[0]
        for a, t in (
            ("Jörg Müller", "The Ärger of It"),
            ("van der Berg, Jan", "Self-Attention: a Study"),
            ("Łukasz Ołówek", "42"),
            ("\u5f20\u4f1f", "\u6df1\u5ea6"),
        )
    ]
    assert keys == [
        "muller2024arger",
        "vanderberg2024self",
        "olowek202442",
        "unknown2024",
    ]


def test_keys_are_unique_and_do_not_depend_on_the_other_papers():
    same = [paper(n) for n in range(1, 2000)]
    keys = [e["key"] for e in fields(bibtex(same))]
    assert len(set(keys)) == len(same)
    far = [
        Citation(id=UUID(int=n << 104), title="T", authors=["A B"]) for n in (1, 2, 3)
    ]
    alone = [fields(bibtex([p]))[0]["key"] for p in far]
    assert [e["key"] for e in fields(bibtex(far[::-1]))] == alone[::-1]
    assert bibtex([far[0], far[0]]) == bibtex([far[0]])


def test_csv_has_no_formula_cells():
    for start in (
        "=",
        "+",
        "-",
        "@",
        "|",
        "%",
        "\t=",
        "\r\n=",
        "\u200b=",
        " =",
        "\uff1d",
    ):
        p = paper(
            title=start + 'HYPERLINK("http://evil.invalid")',
            authors=[start + "1"],
            venue=start + "x",
            url=start + "y",
        )
        for row in csv.reader(io.StringIO(csv_text([p]))):
            assert all(c[:1] not in "=+-@|%\t\r\uff1d" or not c for c in row), start
    p = paper(
        title='Commas, "quotes" and\nlines',
        year=None,
        published_on=date(2024, 1, 2),
    )
    (cells,) = list(csv.DictReader(io.StringIO(csv_text([p]))))
    assert cells["title"] == 'Commas, "quotes" and lines'
    assert cells["authors"] == "Ada Example; Sample, Bo"
    assert (cells["year"], cells["doi"], cells["published_on"]) == (
        "",
        "",
        "2024-01-02",
    )


def test_markdown():
    p = paper(doi="10.1000/a(b)", arxiv_id="2401.01234", venue="Journal")
    assert markdown([p]) == (
        "# References\n\n- Ada Example, Sample, Bo (2024). "
        "[A Synthetic Paper](https://doi.org/10.1000/a%28b%29). Journal.\n"
    )
    text = markdown([paper(authors=[], year=None, title=" ")])
    assert "Unknown author (no year). Untitled." in text
    many = markdown([paper(authors=[f"A{n} B" for n in range(12)])])
    assert "A9 B and others (2024)" in many and "A10" not in many


def test_markdown_shows_hostile_text_as_text():
    title = (
        "![x](http://evil.invalid/p.png) <img src=x> [a](b)\n# Top `c` www.evil.invalid"
    )
    for url in (
        "javascript:alert(1)",
        "https://a.b/)[x](http://evil.invalid",
        "http://a b",
        None,
    ):
        text = markdown([paper(title=title, authors=[title], venue=title, url=url)])
        shown = re.sub(r"\\.", "", text)  # without everything that is escaped
        assert text.count("\n") == 3
        assert "<" not in shown and "`" not in shown and "!" not in shown
        assert "www." not in shown and "javascript" not in shown
        links = re.findall(r"\]\(([^)]*)\)", shown)
        assert links == (
            ["https://a.b/%29%5Bx%5D%28http://evil.invalid"]
            if url and url.startswith("https")
            else []
        )
