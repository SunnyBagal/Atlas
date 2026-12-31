"""Resume claims and the check for facts nobody confirmed. Pure functions, no I/O.

The check is deliberately strict: a word it cannot place is shown to the owner.
It compares words, not meaning, so a supported word used in a false sentence
still needs the owner's eyes. That is why every change needs a decision.
"""

import re
from collections.abc import Sequence
from dataclasses import dataclass
from difflib import SequenceMatcher
from itertools import zip_longest

from .terms import canonical, find

BULLET = re.compile(r"^\s*[-*•]\s+(.+?)\s*$")
CONTACT = re.compile(
    r"[\w.+-]+@[\w-]+\.[\w.-]+|(?<![\w-])(?!(?:19|20)\d\d\b)\+?\d[\d ()./-]{7,}\d(?![\w-])"
    r"|(?:https?://|www\.)\S+|\b(?:linkedin|github)\.com/\S+",
    re.IGNORECASE,
)
HIDDEN = "[contact removed]"
NUMBER = re.compile(r"(?<![\w.])[$€£₹]?\d[\d,]*(?:\.\d+)?(?:\s?%|[kKmMbBxX]\b|\+)?")


def _set(text: str) -> frozenset[str]:
    return frozenset(text.split())


NUMBER_WORDS = _set(
    """two three four five six seven eight nine ten eleven twelve twenty thirty forty fifty hundred hundreds
    thousand thousands million millions billion billions dozen dozens half twice double doubled triple tripled
    quadrupled"""
)
DEGREES = _set(
    """phd doctorate doctoral master masters msc mtech mba bachelor bachelors bsc btech degree diploma
    certified certification graduate honours honors"""
)
# Capitalised only because they start a sentence, or ordinary in a letter.
ORDINARY = _set(
    """a about above achieved across added adopted after all also am an analysed analyzed and applied applying are as
    at automated be because benchmarked best both built but by can checked collaborated compared completed
    conducted contributed coordinated created currently dear debugged delivered deployed described designed developed
    documented each earlier engineered evaluated evidence experience explained focused for from had handled have
    hello helped hi hiring how i identified implemented improved in integrated investigated is it its kind launched
    led learned made maintained managed manager measured mentored monitored more most my of on optimised optimized
    or our over owned performed planned prepared presented produced profiled project projects prototyped published
    ran recent recently reduced refactored regards relevant replaced reported researched reviewed role selected
    set shared shipped since sincerely skills so some studied summary supported taught team tested thank thanks
    that the their these they this through to tracked trained under used using was we what when where which while
    who why with work worked working would wrote yes you your"""
)


def split_claims(content_md: str) -> list[str]:
    return [m[1] for line in content_md.splitlines() if (m := BULLET.match(line))]


def redact(text: str) -> str:
    return CONTACT.sub(HIDDEN, text)


def _words(text: str) -> set[str]:
    return {w.lower() for w in re.findall(r"[^\W_]+", text)}


def _numbers(text: str) -> set[str]:
    return {
        re.sub(r"[,\s$€£₹+]", "", m).lower() for m in NUMBER.findall(text) if m.strip()
    }


@dataclass(frozen=True)
class Proof:
    """Something the owner confirmed: an evidence item with its skills."""

    id: str
    text: str


@dataclass(frozen=True)
class Verdict:
    supported: bool
    reason: str
    evidence_ids: list[str]


class Checker:
    """Knows the resume and the confirmed evidence, nothing else."""

    def __init__(
        self,
        resume: str,
        proofs: Sequence[Proof] = (),
        title: str = "",
        employer: str = "",
    ):
        self.proofs = list(proofs)
        known = "\n".join([resume, *(p.text for p in proofs)])
        self.known = known.lower()
        self.words, self.numbers = _words(known), _numbers(known)
        self.terms = {t.lower() for t in find(known)}
        # Naming the job applied for is not a claim, but only in these phrases.
        phrases = []
        if title and employer:
            phrases.append(f"the {title} role at {employer}")
        if title:
            phrases.append(f"the {title} role")
        if employer:
            phrases.append(f"{employer} team")
        self.phrases = [" ".join(p.split()) for p in phrases]

    def new_facts(self, text: str) -> list[str]:
        for phrase in self.phrases:
            text = " ".join(text.split()).replace(phrase, "it")
        links = [m for m in CONTACT.findall(text) if m.lower() not in self.known]
        text = CONTACT.sub(" ", text)
        found = [m.strip() for m in NUMBER.findall(text) if m.strip()]
        found = [m for m in found if not _numbers(m) <= self.numbers]
        for term in find(text):
            if term.lower() not in self.terms and not _words(term) <= self.words:
                found.append(term)
        for match in re.finditer(r"[^\W_]+(?:['’.&-][^\W_]+)*", text):
            token = match[0]
            parts = _words(token) - {"s", "t", "ll", "ve", "re", "d", "m"}
            unknown = {p for p in parts if p not in self.words and not p.isdigit()}
            if not unknown:
                continue
            fact = unknown & (NUMBER_WORDS | DEGREES)
            name = any(c.isupper() for c in token) and unknown - ORDINARY
            mixed = re.search(r"\d", token) and re.search(r"[^\W\d_]", token)
            if fact or name or mixed:
                found.append(token)
        covered = {w for f in found if " " in f for w in _words(f)}
        return links + [
            f
            for f in dict.fromkeys(found)
            if " " in f or not _words(f) or not _words(f) <= covered
        ]

    def check(self, text: str) -> Verdict:
        if not text.strip():
            return Verdict(True, "Only removes text.", [])
        found = self.new_facts(text)
        facts = {t.lower() for t in find(text)}
        ids = [p.id for p in self.proofs if facts & {t.lower() for t in find(p.text)}]
        ids += [p.id for p in self.proofs if p.id not in ids and _overlap(text, p.text)]
        if found:
            names = ", ".join(f'"{f}"' for f in found[:6])
            return Verdict(
                False, f"Not in your resume or confirmed evidence: {names}.", ids
            )
        if ids:
            return Verdict(
                True,
                "Confirmed evidence covers the same subject. Check that it says this.",
                ids,
            )
        return Verdict(
            True,
            "No new number, name, tool, date or degree, but nothing confirms it. Check that it is true.",
            [],
        )


def _overlap(text: str, proof: str) -> bool:
    title = proof.splitlines()[0].strip().lower() if proof.strip() else ""
    return len(title) > 5 and title in text.lower()


# Draft changes


@dataclass(frozen=True)
class Change:
    before: str
    after: str


def segments(base: str, content: str) -> list[str | Change]:
    """Lines that stay, and changes in reading order. Joining the result with
    every change accepted gives `content`; with every change rejected, the base
    apart from blank lines."""
    old, new = base.splitlines(), content.splitlines()
    result: list[str | Change] = []
    for tag, a, b, c, d in SequenceMatcher(
        None, old, new, autojunk=False
    ).get_opcodes():
        if tag == "equal":
            result += old[a:b]
            continue
        # Line by line, so that each fact gets its own decision.
        for x, y in zip_longest(old[a:b], new[c:d]):
            one, two = (x or "").strip(), (y or "").strip()
            if one == two:
                result += [] if y is None else [y]
                continue
            result.append(Change(x if x and one else "", y if y and two else ""))
            # A blank line on either side is layout and stays.
            if (x is not None and not one) or (y is not None and not two):
                result.append("")
    return result


def changes(base: str, content: str) -> list[Change]:
    return [s for s in segments(base, content) if isinstance(s, Change)]


def render(base: str, content: str, decisions: Sequence[str | None]) -> str:
    """The text with rejected changes put back. Undecided changes stay visible."""
    lines: list[str] = []
    order = iter(decisions)
    for part in segments(base, content):
        if isinstance(part, Change):
            rejected = next(order) == "reject"
            text = part.before if rejected else part.after
            if text.strip():
                lines += text.split("\n")
        else:
            lines.append(part)
    text = re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()
    return text + "\n" if text else ""


# Built-in drafts, used when no model is connected


def resume_draft(
    resume: str, wanted: Sequence[str], proofs: Sequence[tuple[Proof, Sequence[str]]]
) -> str:
    """Add a short section that points at confirmed evidence for this job.
    Returns the resume unchanged when there is nothing confirmed to add."""
    need = {canonical(w).lower() for w in wanted}
    lines = []
    for proof, skills in proofs:
        used = [s for s in skills if canonical(s).lower() in need]
        title = proof.text.splitlines()[0]
        if used and title.lower() not in resume.lower():
            lines.append(f"- {', '.join(used)}: {title}")
    if not lines:
        return resume
    return resume.rstrip() + "\n\n## Relevant evidence\n" + "\n".join(lines[:5]) + "\n"


def letter_draft(
    kind: str,
    title: str,
    employer: str,
    claims: Sequence[str],
    wanted: Sequence[str],
    proofs: Sequence[tuple[Proof, Sequence[str]]],
) -> str:
    """Only the owner's own sentences and evidence titles, never new ones."""
    need = {canonical(w).lower() for w in wanted}
    facts = [
        p.text.splitlines()[0]
        for p, skills in proofs
        if need & {canonical(s).lower() for s in skills}
    ]
    facts += [c for c in claims if need & {t.lower() for t in find(c, wanted)}]
    points = list(dict.fromkeys(facts))[: 2 if kind == "outreach" else 4]
    opening = f"I am applying for the {title} role at {employer}."
    if kind == "outreach":
        opening = f"I am interested in the {title} role at {employer}."
    parts = ["Hello,", opening]
    if points:
        parts.append("Relevant work:")
        parts += [f"- {p}" for p in points]
    parts.append("I would be glad to talk about the work.")
    return "\n\n".join(parts) + "\n"
