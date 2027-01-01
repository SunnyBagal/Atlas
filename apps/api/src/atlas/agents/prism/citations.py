"""Citations as BibTeX, CSV and Markdown, from stored fields only. Nothing is guessed."""

import csv
import io
import re
import unicodedata
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date
from uuid import UUID

UNVERIFIED = "identifier not verified"
WITHDRAWN = "withdrawn"
SUPERSEDED = "superseded by a newer version"


@dataclass(frozen=True, kw_only=True)
class Citation:
    """The stored fields of a paper, with the names that `Paper` uses."""

    id: UUID
    title: str
    authors: list[str]
    kind: str = "other"
    year: int | None = None
    venue: str | None = None
    doi: str | None = None
    arxiv_id: str | None = None
    url: str | None = None
    published_on: date | None = None
    identifiers: str = "unverified"
    publication_status: str = "unknown"


def _flat(text: str | None) -> str:
    """One line without characters that are invisible or turn the text around."""
    text = "".join(
        " " if c.isspace() else "" if unicodedata.category(c) in ("Cc", "Cf") else c
        for c in text or ""
    )
    return " ".join(text.split())


def _notes(p: Citation) -> list[str]:
    notes = []
    if p.publication_status == "withdrawn":
        notes.append(WITHDRAWN)
    elif p.publication_status == "superseded":
        notes.append(SUPERSEDED)
    if p.identifiers != "verified":
        notes.append(UNVERIFIED)
    return notes


# BibTeX

ESCAPES = str.maketrans(
    {
        "\\": r"\textbackslash{}",
        "{": r"\{",
        "}": r"\}",
        "$": r"\$",
        "&": r"\&",
        "%": r"\%",
        "#": r"\#",
        "_": r"\_",
        "~": r"\textasciitilde{}",
        "^": r"\textasciicircum{}",
        '"': "''",
    }
)
SKIP = {"a", "an", "the", "on", "of", "in", "for", "to", "and", "with", "is", "are"}
SPECIAL = str.maketrans({"ß": "ss", "ø": "o", "đ": "d", "ł": "l", "æ": "ae", "œ": "oe"})


def _escape(text: str | None) -> str:
    return _flat(text).translate(ESCAPES)


def _address(text: str | None) -> str:
    """Identifiers and addresses are read letter by letter, so "\\_" would break them.
    Only what could end the field is encoded."""
    return re.sub(r"[\\{}\s\"]", lambda m: f"%{ord(m[0]):02X}", _flat(text))


def _ascii(text: str) -> str:
    text = unicodedata.normalize("NFKD", text.lower().translate(SPECIAL))
    return re.sub(r"[^a-z0-9 ]", "", text.encode("ascii", "ignore").decode())


def _last_name(author: str) -> str:
    author = _flat(author)
    return author.split(",")[0] if "," in author else author.split(" ")[-1]


def _key(p: Citation) -> str:
    """Stable: made from this paper alone, so the other exported papers do not change it."""
    name = _ascii(_last_name(p.authors[0])).replace(" ", "") if p.authors else ""
    words = _ascii(re.sub(r"[-/:]", " ", _flat(p.title))).split()
    word = next((w for w in words if w not in SKIP), "")
    return f"{name[:30] or 'unknown'}{p.year or 'nd'}{word[:30]}-{p.id.hex[:6]}"


def _keys(papers: Sequence[Citation]) -> list[str]:
    keys: list[str] = []
    for p in papers:
        key = _key(p)
        # Six equal characters are rare. The whole id is then still unique.
        keys.append(f"{key[:-6]}{p.id.hex}" if key in keys else key)
    return keys


def _unique(papers: Sequence[Citation]) -> list[Citation]:
    return list({p.id: p for p in papers}.values())


def _author(name: str) -> str:
    """ "and" separates authors in BibTeX, so a name that holds it is kept together."""
    text = _escape(name)
    group = re.search(r"\band\b", text, re.IGNORECASE) or text.count(",") > 2
    return "{" + text + "}" if group else text


def bibtex(papers: Sequence[Citation]) -> str:
    papers = _unique(papers)
    entries = []
    for key, p in zip(_keys(papers), papers, strict=True):
        article = p.kind == "article" and p.venue
        fields = {
            "title": "{" + _escape(p.title) + "}",  # the inner braces keep the case
            "author": " and ".join(filter(None, map(_author, p.authors))),
            "year": str(p.year) if p.year else "",
            "journal" if article else "howpublished": _escape(p.venue),
            "doi": _address(p.doi),
            "eprint": _address(p.arxiv_id),
            "archiveprefix": "arXiv" if p.arxiv_id else "",
            "url": _address(p.url),
            "note": "; ".join(_notes(p)),
        }
        lines = [f"  {name} = {{{text}}}" for name, text in fields.items() if text]
        kind = "article" if article else "misc"
        entries.append(f"@{kind}{{{key},\n" + ",\n".join(lines) + "\n}\n")
    return "\n".join(entries)


# CSV

COLUMNS = [
    "title",
    "authors",
    "year",
    "kind",
    "venue",
    "doi",
    "arxiv_id",
    "url",
    "published_on",
    "identifiers",
    "status",
]


def _cell(text: str) -> str:
    """A spreadsheet must show the text and never calculate it."""
    text = _flat(text)
    return "'" + text if text[:1] in tuple("=+-@|%\uff1d\uff0b\uff0d\uff20") else text


def csv_text(papers: Sequence[Citation]) -> str:
    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\r\n")
    writer.writerow(COLUMNS)
    for p in _unique(papers):
        cells = [
            p.title,
            "; ".join(map(_flat, p.authors)),
            str(p.year or ""),
            p.kind,
            p.venue or "",
            p.doi or "",
            p.arxiv_id or "",
            p.url or "",
            p.published_on.isoformat() if p.published_on else "",
            "verified" if p.identifiers == "verified" else UNVERIFIED,
            p.publication_status,
        ]
        writer.writerow(map(_cell, cells))
    return out.getvalue()


# Markdown


def _plain(text: str | None) -> str:
    """Text that Markdown shows as it is: no link, picture, heading or HTML."""
    text = re.sub(r"([\\`*_\[\]{}()<>#|!~$&])", r"\\\1", _flat(text))
    # A bare address would become a link.
    return re.sub(r"(?i)\b(https?|ftp|www)(:|\.)", r"\1\\\2", text)


def _link(p: Citation) -> str:
    """Only an address that a citation may have, without characters that end the link."""
    if p.doi and re.fullmatch(r"10\.\d{4,9}[!-~]*/[!-~]+", p.doi):
        url = "https://doi.org/" + p.doi
    elif p.arxiv_id and re.fullmatch(r"[\w./-]+", p.arxiv_id, re.ASCII):
        url = "https://arxiv.org/abs/" + p.arxiv_id
    else:
        url = p.url or ""
    if not re.fullmatch(r"https?://[!-~]+", url, re.IGNORECASE):
        return ""
    return re.sub(r"[<>()\[\]\\`\"']", lambda m: f"%{ord(m[0]):02X}", url)


def markdown(papers: Sequence[Citation]) -> str:
    lines = ["# References", ""]
    for p in _unique(papers):
        who = ", ".join(map(_plain, p.authors[:10])) or "Unknown author"
        who += " and others" if len(p.authors) > 10 else ""
        title = _plain(p.title) or "Untitled"
        link = _link(p)
        parts = [
            f"{who} ({p.year or 'no year'}).",
            f"[{title}]({link})." if link else f"{title}.",
            f"{_plain(p.venue)}." if p.venue else "",
            f"**{'; '.join(_notes(p)).capitalize()}.**" if _notes(p) else "",
        ]
        lines.append("- " + " ".join(filter(None, parts)))
    return "\n".join(lines) + "\n"
