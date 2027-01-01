"""What one agent's setup is, and how two of them differ. Pure functions."""

from collections.abc import Collection
from difflib import SequenceMatcher
from typing import Any

from atlas.core.auth import digest
from atlas.core.db import encode

from .models import ArchitectPiece

FIELDS = ("max_calls", "max_tokens", "timeout_s")
PROMPT = 20_000


def fingerprint(agent: str, setup: dict[str, Any]) -> str:
    """Covers everything that changes what a run does. The note is not part of it."""
    return digest(
        encode(
            {
                "agent": agent,
                "prompt": setup["prompt"],
                "model_profile": setup["model_profile"],
                "budget": {k: setup["budget"][k] for k in FIELDS},
                "tools": sorted(set(setup["tools"])),
            }
        )
    )


def prompt_diff(old: str, new: str) -> list[ArchitectPiece]:
    """Whole lines. "same" and "old" together are the old text, "same" and "new" the new one."""
    a, b = old.splitlines(keepends=True), new.splitlines(keepends=True)
    pieces: list[ArchitectPiece] = []
    for tag, a1, a2, b1, b2 in SequenceMatcher(
        None, a, b, autojunk=False
    ).get_opcodes():
        if tag == "equal":
            pieces.append(ArchitectPiece(kind="same", text="".join(a[a1:a2])))
            continue
        if a2 > a1:
            pieces.append(ArchitectPiece(kind="old", text="".join(a[a1:a2])))
        if b2 > b1:
            pieces.append(ArchitectPiece(kind="new", text="".join(b[b1:b2])))
    return pieces


def permission_changes(
    old: Collection[str], new: Collection[str]
) -> list[dict[str, str]]:
    return [
        {"kind": "added", "tool": t, "text": f"Can use {t}"}
        for t in sorted(set(new) - set(old))
    ] + [
        {"kind": "removed", "tool": t, "text": f"Can no longer use {t}"}
        for t in sorted(set(old) - set(new))
    ]


def budget_change(old: dict[str, int], new: dict[str, int]) -> list[dict[str, Any]]:
    return [
        {"field": k, "old": old[k], "new": new[k]} for k in FIELDS if old[k] != new[k]
    ]
