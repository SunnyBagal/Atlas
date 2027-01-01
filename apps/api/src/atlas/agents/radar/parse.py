"""Reads pasted comments or a CSV file. Nothing is saved here. Pure functions."""

import csv
import io
import re
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import date
from typing import Any

from .people import LINK, address, reference, without_people

KINDS = ("request", "usage", "purchase", "opinion", "complaint")
COLUMNS = ("text", "source", "url", "date", "kind", "author")
MOST_ROWS = 2000
MOST_TEXT = 4000
YES = {"yes": True, "true": True, "1": True, "no": False, "false": False, "0": False}


@dataclass
class Parsed:
    items: list[dict[str, Any]] = field(default_factory=list)
    problems: list[dict[str, Any]] = field(default_factory=list)
    masked: int = 0


def _problem(
    out: Parsed,
    secret: str,
    line: int,
    text: str,
    reason: str,
    names: Iterable[str] = (),
) -> None:
    # Masked before it is cut: half an address would not be recognised.
    clean, n = without_people(secret, text[: 2 * MOST_TEXT], names)
    clean = clean[:200]
    out.masked += n
    out.problems.append({"line": line, "text": clean, "reason": reason})


def _add(
    out: Parsed,
    secret: str,
    line: int,
    raw: dict[str, str],
    names: list[str],
    keep: Iterable[str] = (),
) -> None:
    def bad(reason: str) -> None:
        _problem(
            out,
            secret,
            line,
            raw.get("text") or "",
            reason,
            [*names, (raw.get("author") or "").strip()],
        )

    text = (raw.get("text") or "").strip()
    if not text:
        return bad("There is no text")
    if "\x00" in text:
        return bad("The text contains a character that cannot be saved")
    if len(text) > MOST_TEXT:
        return bad(f"The text is longer than {MOST_TEXT} characters")
    url = (raw.get("url") or "").strip() or None
    found = address(secret, url) if url else None
    if url and not found:
        return bad("The address is not valid")
    posted = (raw.get("date") or "").strip()
    try:
        on = date.fromisoformat(posted) if posted else None
    except ValueError:
        return bad("Write the date as 2026-12-31")
    if on and not date(1990, 1, 1) <= on <= date(2100, 1, 1):
        return bad("The date is not possible")
    kind = (raw.get("kind") or "").strip().lower() or "opinion"
    if kind not in KINDS:
        return bad(f"The kind is not one of {', '.join(KINDS)}")
    flags = {}
    for name in ("private", "counterexample"):
        value = (raw.get(name) or "").strip().lower()
        if value and value not in YES:
            return bad(f'Write yes or no for "{name}"')
        flags[name] = YES.get(value)
    author = (raw.get("author") or "").strip()
    clean, n = without_people(secret, text, [*names, author], keep)
    source, m = without_people(secret, (raw.get("source") or "").strip()[:200])
    if not source:
        host = re.match(r"https?://([^/?#]+)", found[0]) if found else None
        source = host[1] if host else "pasted"
    out.masked += n + m + bool(author)
    out.items.append(
        {
            "line": line,
            "text": clean,
            "author_ref": reference(secret, author) if author else None,
            "source": source,
            "url": found[0] if found else None,
            "posted_on": on,
            "kind": kind,
            # Without a public address it may be a private message.
            "private": flags["private"] if flags["private"] is not None else not found,
            "counterexample": bool(flags["counterexample"]),
        }
    )


def parse_csv(secret: str, text: str, keep: Iterable[str] = ()) -> Parsed:
    out = Parsed()
    text = text.lstrip("\ufeff")
    head = text.split("\n", 1)[0]
    mark = max(",;\t", key=head.count)
    reader = csv.DictReader(io.StringIO(text, newline=""), delimiter=mark, strict=True)
    try:
        reader.fieldnames = [(n or "").strip().lower() for n in reader.fieldnames or []]
        if "text" not in reader.fieldnames:
            _problem(
                out,
                secret,
                1,
                "",
                f'The first line needs the column "text". Others: {", ".join(COLUMNS[1:])}',
            )
            return out
        rows: list[tuple[int, dict[str, str], bool]] = []
        for r in reader:
            if len(rows) >= MOST_ROWS:
                _problem(
                    out,
                    secret,
                    reader.line_num,
                    "",
                    f"Only the first {MOST_ROWS} rows were read",
                )
                break
            rows.append(
                (
                    reader.line_num,
                    {k: v for k, v in r.items() if k and isinstance(v, str)},
                    None in r,
                )
            )
    except csv.Error:
        _problem(out, secret, reader.line_num, "", "This is not a readable CSV file")
        return out
    names = [
        n for _, r, _ in rows if (n := (r.get("author") or "").strip()) and " " in n
    ]
    # One person often names another one, so every full name is taken out everywhere.
    names = list(dict.fromkeys(names))[:MOST_ROWS]
    folded = [(n, n.casefold()) for n in names]
    for line, r, extra in rows:
        if extra:
            _problem(
                out, secret, line, r.get("text") or "", "This row has too many columns"
            )
        else:
            text = r.get("text", "").casefold()
            _add(out, secret, line, r, [n for n, f in folded if f in text], keep)
    return out


def parse_text(secret: str, text: str, keep: Iterable[str] = ()) -> Parsed:
    """One comment for each paragraph, or for each line when there are no empty lines."""
    out = Parsed()
    text = text.replace("\r\n", "\n").strip("\n")
    mark = r"\n[ \t]*\n\s*" if re.search(r"\n[ \t]*\n", text) else r"\n"
    at, line, n = 0, 1, 0
    for end in [
        *((m.start(), m.end()) for m in re.finditer(mark, text)),
        (len(text), len(text)),
    ]:
        piece = text[at : end[0]]
        if piece.strip():
            n += 1
            if n > MOST_ROWS:
                _problem(
                    out,
                    secret,
                    line,
                    "",
                    f"Only the first {MOST_ROWS} comments were read",
                )
                break
            links = LINK.findall(piece)
            # A link that ends the comment says where it was posted.
            last = links[-1] if links and piece.rstrip().endswith(links[-1]) else None
            body = piece.rstrip().removesuffix(last) if last else piece
            _add(
                out,
                secret,
                line,
                {"text": body if body.strip() else piece, "url": last or ""},
                [],
                keep,
            )
        line += text.count("\n", at, end[1])
        at = end[1]
    return out
