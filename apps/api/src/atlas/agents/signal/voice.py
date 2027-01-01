"""What the voice profile lacks, and where approved samples disagree. Pure."""

import re
from dataclasses import dataclass
from typing import Any

from .claims import PERSON, sentences
from .counting import SYMBOLS
from .flags import phrase

WINS = "Both samples stay. The voice profile decides, not the samples."


@dataclass(frozen=True)
class Sample:
    id: str
    text: str


@dataclass(frozen=True)
class Conflict:
    setting: str
    text: str
    sample_ids: list[str]


def missing(voice: dict[str, Any], approved: int) -> list[str]:
    """Names of the settings that are empty. Zero posts a week is an answer."""
    names = ("audience", "topics", "tone", "avoid", "claim_boundaries")
    gaps = [n for n in names if not voice[n]]
    if voice["posts_per_week"] is None:
        gaps.append("posts_per_week")
    return gaps + ([] if approved else ["samples"])


def _emoji(text: str) -> bool:
    return any(0x1F000 <= ord(c) <= 0x1FAFF or ord(c) in SYMBOLS for c in text)


def _length(text: str) -> float:
    found = [len(s.text.split()) for s in sentences(text)]
    return sum(found) / len(found) if found else 0


def conflicts(samples: list[Sample], never: list[str]) -> list[Conflict]:
    """Settings in which approved samples differ from each other or the profile."""
    found = []

    def split(setting: str, what: str, yes: list[str], no: list[str]) -> None:
        if yes and no:
            text = f"{len(yes)} use {what} and {len(no)} do not. {WINS}"
            found.append(Conflict(setting, text, yes + no))

    for setting, what, test in (
        ("emoji", "emoji", _emoji),
        (
            "hashtags",
            "hashtags",
            lambda t: bool(re.search(r"(?<!\w)#[^\W\d_]\w*", t)),
        ),
        ("exclamation", "exclamation marks", lambda t: "!" in t),
        ("person", "the first person", lambda t: bool(PERSON.search(t))),
    ):
        split(
            setting,
            what,
            [s.id for s in samples if test(s.text)],
            [s.id for s in samples if not test(s.text)],
        )
    short = [s.id for s in samples if 0 < _length(s.text) <= 10]
    long = [s.id for s in samples if _length(s.text) >= 20]
    if short and long:
        text = (
            f"{len(short)} have short sentences and {len(long)} have long ones. {WINS}"
        )
        found.append(Conflict("sentence_length", text, short + long))
    banned = [phrase(w) for w in never if re.search(r"\w", w)]
    used = [s.id for s in samples if any(p.search(s.text) for p in banned)]
    if used:
        text = f"{len(used)} contain a word that the profile says you never use. {WINS}"
        found.append(Conflict("never_words", text, used))
    return found
