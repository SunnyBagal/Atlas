"""Things in a text that the owner should see before it is published.

Pure functions. Flags never hold the text that they point to.
"""

import re
import unicodedata
from dataclasses import dataclass
from hashlib import sha256
from typing import Literal

from atlas.core.secrets import scan

Kind = Literal[
    "secret",
    "contact",
    "private_path",
    "private_source",
    "never_word",
    "hype",
    "over_limit",
    "missing_alt",
]
# These can only be solved, never waved through.
BLOCKING = {"secret", "private_source", "over_limit"}


@dataclass(frozen=True)
class Flag:
    kind: Kind
    block_id: str | None
    label: str
    start: int | None = None
    end: int | None = None
    fragment: str = ""  # hash of the flagged text, to notice that it changed

    @property
    def blocking(self) -> bool:
        return self.kind in BLOCKING


HYPE = re.compile(
    r"(?<!\w)(?:revolution(?:ary|i[sz]e[sd]?|i[sz]ing)|game[- ]?chang(?:er|ers|ing)|ground-?breaking"
    r"|break-?through|mind-?blow(?:ing|n)|jaw-dropping|insane(?:ly)?|unleash\w*|supercharge\w*|skyrocket\w*"
    r"|cutting[- ]edge|next[- ]level|unprecedented|paradigm shift|secret sauce|10x(?= (?:engineer|your|developer))"
    r"|(?:this|it) changes everything|you won[\u2019']t believe|nobody is talking about|no one is talking about"
    r"|(?:like|retweet|repost|share) (?:and|&|\+) (?:like|retweet|repost|share|follow|comment)"
    r"|follow (?:me )?for more|comment below|tag (?:a friend|someone)|link in bio|going viral|must[- ]read)(?!\w)",
    re.IGNORECASE,
)
IMAGE = re.compile(r"!\[([^\]\n]{0,1000})\]\([^)\n]{1,2000}\)")


def _mark(text: str) -> str:
    return sha256(text.encode()).hexdigest()


def phrase(words: str) -> re.Pattern[str]:
    """The owner's word, whole, in any case, with any space or dash inside."""
    parts = [
        re.escape(w) for w in re.split(r"[\s-]+", unicodedata.normalize("NFC", words))
    ]
    return re.compile(
        rf"(?<!\w){r'[\s-]+'.join(p for p in parts if p)}(?!\w)", re.IGNORECASE
    )


def find(
    block_id: str, text: str, alt: str | None, never: list[str], over: bool
) -> list[Flag]:
    """Flags of one block. Positions are code points of the stored text."""
    found: list[Flag] = []

    def add(kind: Kind, label: str, part: str, start: int, end: int, in_alt: bool):
        mark = _mark(part[start:end])
        if in_alt:  # positions are only for the text itself
            label += " in the description of the picture"
            found.append(Flag(kind, block_id, label, fragment=mark))
        else:
            found.append(Flag(kind, block_id, label, start, end, mark))

    banned = [phrase(w) for w in never if re.search(r"\w", w)]
    for part, in_alt in ((text, False), (alt or "", True)):
        for f in scan(part):
            add(f.kind, f.label, part, f.start, f.end, in_alt)
        for pattern in banned:
            for m in pattern.finditer(part):
                add("never_word", "A word you never use", part, *m.span(), in_alt)
        for m in HYPE.finditer(part):
            add(
                "hype",
                "Sounds like hype or asks for reactions",
                part,
                *m.span(),
                in_alt,
            )
    for m in IMAGE.finditer(text):
        if not m[1].strip():
            add(
                "missing_alt", "A picture without a description", text, *m.span(), False
            )
    # null means that there is no picture. Empty means that its description is missing.
    if alt is not None and not alt.strip():
        found.append(Flag("missing_alt", block_id, "A picture without a description"))
    if over:
        found.append(Flag("over_limit", block_id, "Longer than the limit"))
    return found
