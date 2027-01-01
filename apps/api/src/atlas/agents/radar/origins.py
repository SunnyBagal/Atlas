"""Which records come from one source post. Pure functions.

Two people who use the same words stay two people. Records share an origin only
when they have the same address, or the same text and name the same post.
"""

import hashlib
import re
import unicodedata
from collections.abc import Iterable
from dataclasses import dataclass, field

from .people import LINK


def digest(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


def wording(text: str) -> str:
    """The words of a text. Links, case, spaces and punctuation do not count."""
    text = unicodedata.normalize("NFKC", LINK.sub(" ", text)).casefold()
    text = re.sub(r"^\s*rt\b[\s:]*", "", text)
    return " ".join(re.findall(r"\w+|[+#%$\u20ac\u20b9]", text))


@dataclass(frozen=True)
class Record:
    id: str
    text_key: str
    author: str | None = None
    url_key: str | None = None
    post_keys: frozenset[str] = frozenset()
    origin: str | None = None  # None for a record that is not stored yet


@dataclass
class _Group:
    origin: str
    people: dict[str, set[str]] = field(default_factory=dict)  # author -> texts
    texts: set[str] = field(default_factory=set)

    def add(self, r: Record) -> None:
        self.texts.add(r.text_key)
        if r.author:
            self.people.setdefault(r.author, set()).add(r.text_key)

    def other_person(self, r: Record) -> bool:
        """Whether somebody else wrote something else here: two voices, one page."""
        return bool(r.author) and any(
            a != r.author and texts != {r.text_key} for a, texts in self.people.items()
        )


def assign(new: Iterable[Record], stored: Iterable[Record] = ()) -> dict[str, str]:
    """Origin of every new record: one that exists, or the ID of its first record.

    Stored records never move, so a decision of the owner stays. A record joins the
    oldest group that fits and never joins two groups with each other.
    """
    groups: dict[str, _Group] = {}
    by_url: dict[str, dict[str, None]] = {}
    by_post: dict[tuple[str, str], dict[str, None]] = {}

    def put(r: Record, origin: str) -> None:
        groups.setdefault(origin, _Group(origin)).add(r)
        if r.url_key:
            by_url.setdefault(r.url_key, {})[origin] = None
        for p in r.post_keys:
            by_post.setdefault((r.text_key, p), {})[origin] = None

    for r in stored:
        assert r.origin
        put(r, r.origin)
    result: dict[str, str] = {}
    for r in new:
        same_post = [
            o for p in sorted(r.post_keys) for o in by_post.get((r.text_key, p), ())
        ]
        same_url = by_url.get(r.url_key, ()) if r.url_key else ()
        origin = same_post[0] if same_post else None
        if origin is None:
            origin = next((o for o in same_url if not groups[o].other_person(r)), r.id)
        result[r.id] = origin
        put(r, origin)
    return result
