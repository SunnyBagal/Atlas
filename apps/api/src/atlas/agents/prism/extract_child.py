"""Reads one untrusted PDF in a separate process. `extract.py` starts it in a sandbox.

It gets the file on standard input and prints one JSON object. Nothing in the file is
run, opened or fetched: only page text, the title and the names in the catalog are read.
This file uses the standard library and pypdf only, because it runs outside the package.
"""

import json
import math
import re
import sys
from collections import Counter
from dataclasses import dataclass
from itertools import pairwise
from statistics import median
from typing import Any

MOST_PAGES = 1000
MOST_TEXT = 5_000_000  # characters in the whole file
MOST_PASSAGE = 3000
SMALL = 60  # shorter pieces without a sentence end are kept together: tables, figures


class Stop(Exception):
    """Ends the run with one of the codes that extract.py has a sentence for."""


@dataclass
class Line:
    page: int
    text: str
    x: float
    y: float
    size: float
    bold: bool


@dataclass
class Block:
    """A paragraph or a heading, before small pieces are joined."""

    lines: list[Line]
    heading: bool = False


# Text

# Only the ligatures. Full normalisation would turn "10²" into "102".
LIGATURES = str.maketrans(
    {
        "\ufb00": "ff",
        "\ufb01": "fi",
        "\ufb02": "fl",
        "\ufb03": "ffi",
        "\ufb04": "ffl",
        "\ufb05": "st",
        "\ufb06": "st",
    }
)
SPACES = re.compile(r"[\s\x85]+")
CONTROL = re.compile(r"[\x00-\x08\x0e-\x1b\x7f-\x84\x86-\x9f]")
UNSEEN = re.compile("[\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff\ufff9-\ufffb]")
LONE = re.compile("[\ud800-\udfff]")
WORD_HYPHEN = re.compile(r"([^\W\d_]+(?:-[^\W\d_]+)*)[-\u2010\u00ad]$")
LOWER = re.compile(r"[^\W\d_]+")
HYPHENATED = re.compile(r"[^\W\d_]+(?:-[^\W\d_]+)+")


def clean(text: str) -> str:
    # A code that the font does not explain stays visible. "a\x8cle" is not "ale".
    text = CONTROL.sub("\ufffd", LONE.sub("\ufffd", text.translate(LIGATURES)))
    return SPACES.sub(" ", UNSEEN.sub("", text)).strip()


def join(before: str, after: str, known: set[str]) -> str:
    """Two lines of one paragraph. "exam-" + "ple" is one word, "self-" + "attention"
    keeps its hyphen if the file writes it so elsewhere."""
    word, rest = WORD_HYPHEN.search(before), LOWER.match(after)
    if word and rest and rest[0][0].islower():
        whole = f"{word[1]}-{rest[0]}".lower()
        keep = before[-1] != "\u00ad" and ("-" in word[1] or whole in known)
        return before[:-1] + ("-" if keep else "") + after
    if re.search(r"\S[-\u2010\u2013/]$", before):
        return before.replace("\u2010", "-") + after
    return f"{before} {after}"


# Layout

NAMES = (
    "abstract|introduction|(?:related|prior) work|background|preliminaries|methods?|methodology"
    "|approach|model|data|datasets?|experiments?|experimental setup|evaluation|results"
    "|results and discussion|discussion|analysis|ablation stud(?:y|ies)|limitations|conclusions?"
    "|discussion and conclusions?|conclusions? and future work|future work|references|bibliography"
    "|acknowledge?ments?|ethics statement|broader impact|appendix|appendices|supplementary material"
)
# A letter needs a dot: "A.1 Proofs" and "B. Data", but not "A Paper" or "I Think".
NUMBER = r"(?:\d{1,2}(?:\.\d{1,2}){0,3}\.?|[IVX]{1,5}\.|[A-Z](?:\.\d{1,2}){0,3}\.|[A-Z](?:\.\d{1,2}){1,3})\s+"
NAMED = re.compile(rf"(?:{NUMBER})?(?:{NAMES})", re.IGNORECASE)
NUMBERED = re.compile(rf"{NUMBER}[^\W\d_].*")
ENDS = re.compile(r"[.!?:][\"'\u201d\u2019)\]]*$")
PAGE_NUMBER = re.compile(r"[-\u2013 ]*(\d{1,4})[-\u2013 ]*")


def is_heading(line: Line, body: float) -> bool:
    """Only clear cases: a usual name alone in its line, or a numbered line that stands out."""
    if len(line.text) > 100 or line.text[-1] in ".,;:":
        return False
    if re.search(r"(?:\.\s?){4}", line.text):
        return False  # a table of contents
    if NAMED.fullmatch(line.text):
        return line.text[:1].isupper() or line.text[:1].isdigit()
    return bool(NUMBERED.fullmatch(line.text)) and (
        line.bold or line.size > 1.08 * body
    )


def without_page_numbers(lines: list[Line]) -> list[Line]:
    """Drops a number at the edge of a page if it counts along with the pages."""
    found: list[tuple[int, int]] = []
    for i, line in enumerate(lines):
        edge = i in (0, len(lines) - 1) or not (
            lines[i - 1].page == line.page == lines[i + 1].page
        )
        m = PAGE_NUMBER.fullmatch(line.text) if edge else None
        if m:
            found.append((i, int(m[1]) - line.page))
    times = Counter(shift for _, shift in found)
    drop = {i for i, shift in found if times[shift] > 1}
    return [line for i, line in enumerate(lines) if i not in drop]


def body_size(lines: list[Line]) -> float:
    sizes: Counter[float] = Counter()
    for line in lines:
        sizes[round(line.size, 1)] += len(line.text)
    return max(sizes, key=lambda s: (sizes[s], s)) if sizes else 0


def blocks(lines: list[Line], body: float) -> list[Block]:
    """The lines of one page as paragraphs, in the order of the file."""
    result: list[Block] = []
    steps = [
        a.y - b.y for a, b in pairwise(lines) if 0.6 * b.size < a.y - b.y < 2.5 * b.size
    ]
    step = median(steps) if steps else 0
    for line in lines:
        heading = is_heading(line, body)
        last = result[-1] if result else None
        if last is None or heading or last.heading or _breaks(last, line, step):
            result.append(Block([line], heading))
        else:
            last.lines.append(line)
    return result


def _breaks(block: Block, line: Line, step: float) -> bool:
    before = block.lines[-1]
    down = before.y - line.y
    if abs(down) < 0.5 * line.size:
        return False  # the same row
    if down < 0 or down > 8 * line.size:
        # Another column. A sentence may go on there.
        return bool(ENDS.search(before.text)) or not line.text[:1].islower()
    if abs(before.size - line.size) > 0.15 * line.size:
        return True
    if down > 1.25 * (step or 1.2 * line.size):
        return True
    left = before.x
    for a, b in pairwise(reversed(block.lines)):
        if not 0 <= b.y - a.y < 8 * a.size:
            break  # the earlier lines are in another column
        left = min(left, b.x)
    return bool(ENDS.search(before.text)) and line.x - left > 0.8 * line.size


def split(text: str) -> list[str]:
    """Very long paragraphs, cut after a sentence where possible."""
    parts = []
    while len(text) > MOST_PASSAGE:
        head = text[:MOST_PASSAGE]
        ends = [m.end() for m in re.finditer(r"[.!?]\s", head)]
        cut = next((e for e in reversed(ends) if e > MOST_PASSAGE // 3), 0)
        cut = cut or head.rfind(" ") + 1 or MOST_PASSAGE
        parts.append(text[:cut].strip())
        text = text[cut:].strip()
    return [p for p in [*parts, text] if p]


def passages(lines: list[Line]) -> list[dict[str, Any]]:
    """Everything that `lines` says, as passages with page and section."""
    lines = without_page_numbers([ln for ln in lines if ln.text])
    body = body_size(lines)
    known = {
        w.lower() for line in lines for w in HYPHENATED.findall(line.text.rstrip("-"))
    }
    pages: dict[int, list[Line]] = {}
    for line in lines:
        pages.setdefault(line.page, []).append(line)
    result: list[dict[str, Any]] = []
    section: str | None = None
    waiting: dict[str, Any] | None = None  # a heading that nothing followed yet
    small = False

    def add(page: int, text: str) -> None:
        for part in split(text):
            result.append(
                {
                    "page": page,
                    "section": section,
                    "position": len(result) + 1,
                    "text": part,
                }
            )

    for page, its in pages.items():
        small = False
        for block in blocks(its, body):
            text = block.lines[0].text
            for line in block.lines[1:]:
                text = join(text, line.text, known)
            if block.heading:
                if waiting:
                    add(waiting["page"], waiting["text"])
                section = text
                waiting = {"page": page, "text": text}
                small = False
                continue
            waiting = None
            piece = len(text) < SMALL and not ENDS.search(text)
            if (
                piece
                and small
                and len(result[-1]["text"]) + len(text) < MOST_PASSAGE // 2
            ):
                result[-1]["text"] += "\n" + text
            else:
                add(page, text)
            small = piece
    if waiting:
        add(waiting["page"], waiting["text"])
    return [p | {"text": p["text"].replace("\u00ad", "")} for p in result]


# The file


def page_lines(page: Any, number: int) -> list[Line]:
    """The lines of a page with the place and font of their first piece."""
    found: list[Line] = []
    pieces: list[tuple[str, float, float, float, bool]] = []

    def end() -> None:
        text = clean("".join(p[0] for p in pieces))
        seen = [p for p in pieces if p[0].strip()]
        if text and seen:
            size = max(seen, key=lambda p: len(p[0]))[3]
            bold = all(p[4] for p in seen)
            found.append(Line(number, text, seen[0][1], seen[0][2], size, bold))
        pieces.clear()

    def visit(text: str, cm: Any, tm: Any, font: Any, size: Any) -> None:
        try:
            x = tm[4] * cm[0] + tm[5] * cm[2] + cm[4]
            y = tm[4] * cm[1] + tm[5] * cm[3] + cm[5]
            area = (tm[0] * tm[3] - tm[1] * tm[2]) * (cm[0] * cm[3] - cm[1] * cm[2])
            real = abs(float(size)) * math.sqrt(abs(area))
            x, y = float(x), float(y)
        except (ArithmeticError, TypeError, ValueError, IndexError):
            x = y = real = 0.0
        if not all(map(math.isfinite, (x, y, real))):
            x = y = real = 0.0
        name = str((font or {}).get("/BaseFont", ""))
        bold = bool(re.search(r"bold|black|heavy|medi|cmbx", name, re.IGNORECASE))
        first, *more = text.split("\n")
        pieces.append((first, x, y, real or 10.0, bold))
        for part in more:
            end()
            pieces.append((part, x, y, real or 10.0, bold))

    page.extract_text(visitor_text=visit)
    end()
    return found


def damaged(page: Any) -> bool:
    """A page without text: does it have content that could not be unpacked?"""
    parts = page["/Contents"].get_object() if "/Contents" in page else []
    for part in parts if isinstance(parts, list) else [parts]:
        part = part.get_object()
        # Nothing at all still takes some bytes when it is compressed.
        if len(getattr(part, "_data", b"")) > 16 and not part.get_data():
            return True
    return False


def title_of(reader: Any) -> str | None:
    try:
        title = clean(str(reader.metadata.title or "")) if reader.metadata else ""
    except Exception:  # noqa: BLE001 - hostile metadata is no title
        return None
    junk = re.search(r"untitled|^microsoft |\.\w{2,4}$", title, re.IGNORECASE)
    return title[:500] if len(title) > 3 and not junk else None


def active(reader: Any) -> bool:
    """Whether the catalog names scripts, other actions or attached files."""
    try:
        root = reader.root_object
        names = root.get("/Names")
        names = names.get_object() if names is not None else {}
        opens = root.get("/OpenAction")
        opens = opens.get_object() if opens is not None else None
        goes = isinstance(opens, dict) and opens.get("/S") not in (None, "/GoTo")
        return (
            goes
            or "/AA" in root
            or any(k in names for k in ("/JavaScript", "/EmbeddedFiles"))
        )
    except Exception:  # noqa: BLE001 - hostile catalog, only a warning is lost
        return False


def active_page(page: Any) -> bool:
    """Whether a page has scripts of its own, or a file attached to it."""
    try:
        if "/AA" in page:
            return True
        notes = page.get("/Annots")
        notes = notes.get_object() if notes is not None else []
        return any(
            n.get("/Subtype") == "/FileAttachment"
            or "/AA" in n
            or n.get("/A", {}).get_object().get("/S") in ("/JavaScript", "/Launch")
            for n in (x.get_object() for x in notes[:5000])
            if isinstance(n, dict)
        )
    except Exception:  # noqa: BLE001 - hostile page, only a warning is lost
        return False


def listed(pages: list[int]) -> str:
    shown = ", ".join(map(str, pages[:10])) + (" and others" if pages[10:] else "")
    return f"Page {shown}" if len(pages) == 1 else f"Pages {shown}"


def read(data: bytes) -> dict[str, Any]:
    import io

    from pypdf import PdfReader
    from pypdf.errors import LimitReachedError

    if b"%PDF-" not in data[:1024]:
        raise Stop("type")
    if b"%%EOF" not in data[-4096:]:
        raise Stop("broken")  # cut off: the rest would be missing without a word
    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            raise Stop("encrypted")
        count = len(reader.pages)
    except (Stop, MemoryError):
        raise
    except LimitReachedError:
        raise Stop("large") from None
    except Exception:  # noqa: BLE001 - any parser error means the same
        raise Stop("encrypted" if b"/Encrypt" in data else "broken") from None
    if count > MOST_PAGES:
        raise Stop("pages")
    if not count:
        raise Stop("broken")
    lines: list[Line] = []
    empty, failed, large, size, acts = [], [], False, 0, False
    for number in range(1, count + 1):
        try:
            page = reader.pages[number - 1]
            acts = acts or active_page(page)
            its = page_lines(page, number)
            if not its and damaged(page):
                failed.append(number)
                continue
        except MemoryError:
            raise
        except Exception as error:  # noqa: BLE001 - one bad page, named in a warning
            large = large or isinstance(error, LimitReachedError)
            failed.append(number)
            continue
        size += sum(len(line.text) for line in its)
        if size > MOST_TEXT:
            raise Stop("large")
        if not its:
            empty.append(number)
        lines += its
    if not lines:
        raise Stop("large" if large else "broken" if failed else "no_text")
    found = passages(lines)
    warnings = []
    if failed:
        warnings.append(f"{listed(failed)} could not be read.")
    if acts or active(reader):
        warnings.append("The PDF contains scripts or attachments. They were ignored.")
    unknown = sorted({p["page"] for p in found if "\ufffd" in p["text"]})
    if unknown:
        warnings.append(
            f"{listed(unknown)}: some characters could not be decoded and show as \ufffd."
        )
    return {
        "pages": count,
        "empty_pages": sorted(empty + failed),
        "passages": found,
        "title": title_of(reader),
        "warnings": warnings,
    }


def main() -> None:
    import logging
    import resource
    import warnings

    resource.setrlimit(resource.RLIMIT_FSIZE, (0, 0))  # no file grows, not even here
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    cpu = int(sys.argv[2])
    resource.setrlimit(resource.RLIMIT_CPU, (cpu, cpu))
    sys.path.insert(0, sys.argv[1])
    logging.disable(logging.CRITICAL)
    warnings.simplefilter("ignore")
    try:
        answer = read(sys.stdin.buffer.read())
    except Stop as stop:
        answer = {"error": str(stop)}
    except MemoryError:
        answer = {"error": "memory"}
    except Exception:  # noqa: BLE001 - process boundary
        answer = {"error": "failed"}
    sys.stdout.buffer.write(json.dumps(answer, ensure_ascii=False).encode())


if __name__ == "__main__":
    main()
