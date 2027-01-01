"""Finds text that must not leave this computer. Pure functions, no I/O.

It recognises known shapes, not every secret. A clean result is not a promise,
so callers still ask the owner before anything is shared.
"""

import math
import re
from collections import Counter
from collections.abc import Iterator
from dataclasses import dataclass
from typing import Literal

Kind = Literal["secret", "contact", "private_path"]
MASK = "[removed]"


@dataclass(frozen=True)
class Finding:
    """Where something was found. It never holds the text itself."""

    kind: Kind
    label: str
    start: int
    end: int


SHAPES: tuple[tuple[Kind, str, re.Pattern[str]], ...] = (
    (
        "secret",
        "Private key",
        re.compile(
            r"-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----"
            r"(?:.*?-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----|.*)",
            re.DOTALL,
        ),
    ),
    (
        "secret",
        "Service key",
        re.compile(
            r"(?<![A-Za-z0-9])(?:sk|pk|rk)[-_][A-Za-z0-9_-]{16,}"
            r"|(?<![A-Za-z0-9])gh[opsur]_[A-Za-z0-9]{20,}"
            r"|(?<![A-Za-z0-9])github_pat_[A-Za-z0-9_]{20,}"
            r"|(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{16,}"
            r"|(?<![A-Za-z0-9])xox[abeoprs]-[A-Za-z0-9-]{10,}"
            r"|(?<![A-Za-z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}(?![0-9A-Z])"
            r"|(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}"
            r"|(?<![A-Za-z0-9])(?:hf|npm)_[A-Za-z0-9]{20,}"
        ),
    ),
    (
        "secret",
        "Signed token",
        re.compile(r"\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}"),
    ),
    (
        "secret",
        "Password in an address",
        re.compile(r"\b[a-z][a-z0-9+.-]{1,30}://[^\s/:@]{0,100}:[^\s/@]{1,200}@"),
    ),
    (
        "contact",
        "Email address",
        re.compile(r"(?<![\w.+-])[\w.+-]{1,64}@[\w-]{1,63}(?:\.[\w-]{2,63}){1,5}"),
    ),
    (
        "contact",
        "Phone number",
        re.compile(r"(?<![\w+.-])\+\d{1,3}[ -]?(?:\(?\d{2,5}\)?[ -]?){2,4}\d(?!\w)"),
    ),
    (
        "private_path",
        "Folder on this computer",
        re.compile(
            r"(?:/Users/|/home/|\b[A-Za-z]:\\Users\\)[^\s\"'`<>|:/\\]+"
            r"(?:[/\\][^\s\"'`<>|:]*)?"
        ),
    ),
)
# `name = value`, `"name": "value"` and `export NAME=value`.
ASSIGNED = re.compile(
    r"(?i)[\"']?\b[\w.-]{0,40}(?:password|passwd|secret|token|api[_-]?key|access[_-]?key"
    r"|private[_-]?key|credential)s?[\w-]{0,20}[\"']?\s{0,3}(?:=|:)\s{0,3}"
    r"(?:\"(?P<a>[^\"\n]{6,400})\"|'(?P<b>[^'\n]{6,400})'|(?P<c>[^\s\"',;()\[\]{}]{8,400}))"
)
BEARER = re.compile(r"(?i)\b(?:bearer|basic)\s+(?P<a>[A-Za-z0-9+/_.=-]{16,})")
# Values that stand for a secret without being one.
STAND_IN = re.compile(
    r"(?i)^(?:[x*.•-]+|<.*>|\$.*|%.*%|\{.*\}|\[.*\]|(?:your|my|example|changeme|placeholder|dummy"
    r"|redacted|removed|none|null|true|false|undefined|optional|required)\b.*)$"
)


def _entropy(text: str) -> float:
    n = len(text)
    return -sum(c / n * math.log2(c / n) for c in Counter(text).values())


def _is_secret_value(value: str, quoted: bool) -> bool:
    if STAND_IN.match(value):
        return False
    if quoted:
        return not re.fullmatch(r"[A-Za-z]+(?: [A-Za-z]+)+[.!?]?", value)
    # Unquoted text may be code or a sentence, so it must look random.
    return (
        bool(re.search(r"\d", value))
        and not re.search(r"[.(]\w*$|\(", value)
        and _entropy(value) >= 2.5
    )


def _found(text: str) -> Iterator[Finding]:
    for kind, label, pattern in SHAPES:
        for m in pattern.finditer(text):
            yield Finding(kind, label, m.start(), m.end())
    for m in ASSIGNED.finditer(text):
        name = next(k for k in "abc" if m[k] is not None)
        if _is_secret_value(m[name], name != "c"):
            yield Finding("secret", "Password or key", *m.span(name))
    for m in BEARER.finditer(text):
        if re.search(r"\d", m["a"]) and _entropy(m["a"]) >= 3:
            yield Finding("secret", "Sign-in header", *m.span("a"))


def scan(text: str) -> list[Finding]:
    """Findings in order, without overlaps. A secret wins over other kinds."""
    kept: list[Finding] = []
    order = sorted(
        _found(text), key=lambda f: (f.kind != "secret", f.start, f.start - f.end)
    )
    for f in order:
        if all(f.end <= k.start or f.start >= k.end for k in kept):
            kept.append(f)
    return sorted(kept, key=lambda f: f.start)


def mask(text: str) -> str:
    parts, at = [], 0
    for f in scan(text):
        parts += [text[at : f.start], MASK]
        at = f.end
    return "".join([*parts, text[at:]])
