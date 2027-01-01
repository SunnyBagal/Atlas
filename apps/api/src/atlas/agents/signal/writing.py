"""Text work without a model: hashes, hooks, export and the built-in drafts. Pure."""

# ruff: noqa: SIM905, TRY004 - readable word lists; bad answers are ValueError

import json
import re
from dataclasses import dataclass
from hashlib import sha256
from typing import Any, Literal

from atlas.core.secrets import MASK, mask, scan

from .claims import holds_fact, numbers, sentences
from .counting import measure
from .flags import HYPE

Format = Literal["post", "thread", "log", "linkedin"]
Action = Literal["precise", "evidence", "shorten"]
HookKind = Literal["observation", "question", "result"]
LIMITED = ("post", "thread")
MOST_BLOCKS = 100


@dataclass(frozen=True)
class Part:
    text: str
    alt_text: str | None = None


@dataclass(frozen=True)
class Hook:
    text: str
    kind: HookKind


@dataclass(frozen=True)
class Written:
    hooks: list[Hook]
    blocks: list[str]


def fingerprint(format: str, parts: list[Part]) -> str:
    """Covers everything that is approved: format, order, text and descriptions."""
    data = [format, [[p.text, p.alt_text] for p in parts]]
    return sha256(json.dumps(data, ensure_ascii=True).encode()).hexdigest()


def export(format: str, parts: list[Part], markdown: bool) -> str:
    """The stored text, block by block. Nothing is added to a single post."""
    texts = [p.text for p in parts]
    if markdown:
        many = len(parts) > 1 and format == "thread"
        texts = [
            (f"**{i}/{len(parts)}**\n\n" if many else "")
            + p.text
            + (f"\n\n_Picture: {p.alt_text}_" if p.alt_text else "")
            for i, p in enumerate(parts, 1)
        ]
    return ("\n\n---\n\n" if format == "thread" else "\n\n").join(texts)


SMALL = set(
    (
        "a an the and or but of to in on at for with from by is are was were be it its this that"
        " i my we our you your what how why when does do did so as not"
    ).split()
)


def _words(text: str) -> set[str]:
    words = set(re.findall(r"\w+", text.casefold()))
    return words - SMALL or words


def overlap(a: str, b: str) -> float:
    """Share of the shorter text's words that the other one has too."""
    x, y = _words(a), _words(b)
    return len(x & y) / min(len(x), len(y)) if x and y else 0.0


def distinct(hooks: list[Hook]) -> list[Hook]:
    """Drops a hook that says mostly what an earlier one says."""
    kept: list[Hook] = []
    for h in hooks:
        if all(overlap(h.text, k.text) <= 0.5 for k in kept):
            kept.append(h)
    return kept[:3]


def similar(a: str, b: str) -> bool:
    """Two titles for what is probably the same idea."""
    x, y = _words(a), _words(b)
    return a.casefold().strip() == b.casefold().strip() or (
        bool(x and y) and len(x & y) / len(x | y) >= 0.6
    )


def put_hook(text: str, hook: str, earlier: str | None) -> str:
    """The hook first, in place of an earlier hook that still stands there."""
    for known in (hook, earlier):
        if known and (text == known or text.startswith(known + "\n")):
            text = text[len(known) :].lstrip("\r\n")
            break
    return f"{hook}\n\n{text}" if text.strip() else hook


# Built-in writing, used when no model is connected. It only reorders the owner's text.


def _facts(text: str) -> list[str]:
    """Sentences of the note, without any that held something private."""
    clean = re.sub(r"(?m)^\s*(?:#+|[-*+]|\d+[.)])\s+", "", mask(text))
    return [s.text for s in sentences(clean) if MASK not in s.text]


def _pack(facts: list[str], limit: int, most: int) -> list[list[str]]:
    groups: list[list[str]] = []
    for f in facts:
        fits = groups and len(groups[-1]) < most
        if fits and measure(" ".join([*groups[-1], f]))[0] <= limit:
            groups[-1].append(f)
        else:
            groups.append([f])
    return groups


def compose(format: str, title: str, note: str, sources: str, limit: int) -> Written:
    title = mask(title)
    facts = _facts(note)
    if not any(map(holds_fact, facts)):
        facts += [f for f in _facts(sources) if f not in facts]
    facts = facts[:40] or [title]
    hooks = [
        Hook(facts[0], "observation"),
        Hook(f"What is behind this: {title}?", "question"),
    ]
    hooks += [Hook(f, "result") for f in facts[1:] if numbers(f)][:1]
    if format == "post":
        blocks = [" ".join(_pack(facts, limit, 40)[0])]
    elif format == "thread":
        blocks = [" ".join(g) for g in _pack(facts, limit, 2)[:25]]
    elif format == "log":
        blocks = ["\n".join([title, *(f"- {f}" for f in facts)])]
    else:
        blocks = [" ".join(g) for g in _pack(facts, 600, 3)]
    return Written(distinct(hooks), blocks)


FILLER = re.compile(
    r"(?<!\w)(?:really|very|just|actually|basically|simply|quite|literally|honestly|totally"
    r"|kind of|sort of|needless to say|as a matter of fact)(?!\w),?[ \t]*",
    re.IGNORECASE,
)
SHORTER = {
    "in order to": "to",
    "due to the fact that": "because",
    "at this point in time": "now",
    "a large number of": "many",
    "is able to": "can",
}


def source_note(title: str, url: str | None) -> str:
    """Names a source in the text. Checking knows exactly this form."""
    return f"(Source: {mask(title + (f', {url}' if url else ''))})"


def revise(action: str, before: str, source: str) -> str:
    """Only removes empty words, or names the source. It never adds a fact."""
    if action == "evidence":
        return f"{before.rstrip()} {source}"
    text = FILLER.sub("", before)
    if action == "precise":
        text = HYPE.sub("", text)
    else:
        for long, short in SHORTER.items():
            text = re.sub(rf"(?<!\w){long}(?!\w)", short, text, flags=re.IGNORECASE)
    text = re.sub(r"(?<=\S)[ \t]{2,}", " ", text)
    text = re.sub(r"[ \t]+([.,;:!?])", r"\1", text)
    if before[:1].isupper() and text[:1].islower():
        text = text[:1].upper() + text[1:]
    return text if text.strip() else before


# Answers of a model


def _text(value: Any, most: int) -> str:
    if not isinstance(value, str) or not value.strip() or len(value) > most:
        raise ValueError("Invalid text")
    if "\x00" in value or any(0xD800 <= ord(c) <= 0xDFFF for c in value):
        raise ValueError("Invalid characters")
    return value.strip()


def read_written(format: str, reply: dict) -> Written:
    hooks, blocks = reply["hooks"], reply["blocks"]
    if not isinstance(hooks, list) or not isinstance(blocks, list):
        raise ValueError("Invalid draft")
    if not 1 <= len(blocks) <= (1 if format == "post" else 25) or len(hooks) > 6:
        raise ValueError("Invalid draft")
    found = []
    for h in hooks:
        if h["kind"] not in ("observation", "question", "result"):
            raise ValueError("Invalid hook")
        found.append(Hook(_text(h["text"], 1000), h["kind"]))
    return Written(distinct(found), [_text(b, 10000) for b in blocks])


def hidden(
    text: str, start: int, end: int, only: str | None = None
) -> tuple[str, list[str]]:
    """The selection with private parts masked, and those parts in order.

    The whole text is searched, so half a selected address is found too.
    """
    shown: list[str] = []
    parts: list[str] = []
    at = start
    for f in scan(text):
        low, high = max(f.start, start), min(f.end, end)
        if low < high and only in (None, f.kind):
            shown += [text[at:low], MASK]
            parts.append(text[low:high])
            at = high
    return "".join([*shown, text[at:end]]), parts


def read_revision(reply: dict, parts: list[str]) -> str:
    """Puts the masked parts back. They must all still be there, in order."""
    pieces = _text(reply["after"], 10000).split(MASK)
    if len(pieces) != len(parts) + 1:
        raise ValueError("A private part was lost or added")
    return pieces[0] + "".join(p + t for p, t in zip(parts, pieces[1:], strict=True))
