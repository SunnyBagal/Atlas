"""Recognise skill names in free text. Pure functions, no I/O."""

import re
from collections.abc import Iterable, Iterator
from dataclasses import dataclass, field
from functools import lru_cache

from .words import REQUIREMENT_WORDS

# Canonical term -> other spellings. Only used to read text, never to rate anybody.
LEXICON: dict[str, tuple[str, ...]] = {
    "A/B testing": ("ab testing",),
    "Airflow": (),
    "AWS": ("amazon web services",),
    "Azure": (),
    "C++": (),
    "CI/CD": (),
    "Computer vision": (),
    "CUDA": (),
    "Deep learning": (),
    "Distributed training": (),
    "Docker": (),
    "FastAPI": (),
    "Fine-tuning": ("fine tuning", "finetuning"),
    "GCP": ("google cloud",),
    "Golang": (),
    "Hugging Face": ("huggingface",),
    "JAX": (),
    "Java": (),
    "JavaScript": (),
    "Kafka": (),
    "Kubernetes": ("k8s",),
    "LangChain": (),
    "LLM": ("llms", "large language model", "large language models"),
    "LLM evaluation": ("llm evaluations", "llm evals", "llm eval", "evals"),
    "Machine learning": (),
    "MLOps": (),
    "NLP": ("natural language processing",),
    "NumPy": (),
    "Pandas": (),
    "PostgreSQL": ("postgres",),
    "Prompt engineering": (),
    "Python": (),
    "PyTorch": ("torch",),
    "RAG": ("retrieval augmented generation", "retrieval-augmented generation"),
    "Ray": (),
    "React": (),
    "Reinforcement learning": (),
    "Rust": (),
    "scikit-learn": ("sklearn",),
    "Spark": ("pyspark",),
    "SQL": (),
    "Statistics": (),
    "TensorFlow": (),
    "Terraform": (),
    "Transformers": (),
    "TypeScript": (),
    "Vector databases": ("vector database", "vector db"),
}
# Everyday words when written in lower case ("respond", "a spark of", "array").
CASED = {"Ray", "Spark", "React", "Rust", "Transformers"}
# Too short to be sure about. Matched only in this exact spelling, and treated as
# unknown unless the owner lists a skill with this name.
UNCLEAR = {"Go", "R", "C"}
UNCLEAR_PATTERN = re.compile(r"(?<![\w&.-])(?:Go|R|C)(?![\w+#&'’-])(?! to\b)(?!\.\w)")
ALIASES = {
    alias.lower(): name for name, more in LEXICON.items() for alias in (name, *more)
}


def canonical(name: str) -> str:
    value = " ".join(name.split())
    return ALIASES.get(value.lower(), value)


def fold(text: str) -> str:
    """Lower case. Patterns that ignore case also match these letters to s and i,
    but lower() keeps them, so a lookup of the matched text would fail."""
    return text.lower().replace("ſ", "s").replace("i̇", "i").replace("ı", "i")


def options(names: Iterable[str]) -> str:
    """One pattern for many names. Longest first, so "LLM evaluation" wins over
    "LLM". Names are grouped by first letter, which spares most comparisons."""
    groups: dict[str, list[str]] = {}
    for name in sorted(names, key=len, reverse=True):
        groups.setdefault(name[0], []).append(re.escape(name[1:]))
    return "|".join(
        f"{re.escape(first)}(?:{'|'.join(rest)})" for first, rest in groups.items()
    )


class Search:
    """Finds a pattern written in lower case, whatever the case of the text.
    Plain text is lowered first, which is much faster than ignoring case and
    keeps every position. Other letters can change length, so they are not."""

    def __init__(self, pattern: str) -> None:
        self.lower = re.compile(pattern)
        self.any = re.compile(pattern, re.IGNORECASE)

    def finditer(self, text: str) -> Iterator[re.Match[str]]:
        if text.isascii():
            return self.lower.finditer(text.lower())
        return self.any.finditer(text)


@lru_cache(maxsize=64)
def _table(names: tuple[str, ...]) -> tuple[dict[str, str], frozenset[str], Search]:
    given = {
        n.lower(): canonical(n)
        for n in names
        if n.strip() and n.strip().capitalize() not in UNCLEAR
    }
    table = ALIASES | given
    search = Search(rf"(?<![\w+#])(?:{options(table)})(?![\w+#])")
    return table, frozenset(given), search


def locate(text: str, names: Iterable[str] = ()) -> list[tuple[str, int, int]]:
    """(term, start, end) for each known term or given name, in reading order.
    Positions refer to the text with its white space collapsed."""
    flat = " ".join(text.split())
    table, given, search = _table(tuple(names))
    result = [(m[0], m.start(), m.end()) for m in UNCLEAR_PATTERN.finditer(flat)]
    for hit in search.finditer(flat):
        start, end = hit.span()
        word = flat[start:end]
        name = table.get(word.lower()) or table.get(fold(word))
        if name is None:
            continue
        if name in CASED and word.lower() not in given and word[0].islower():
            continue
        result.append((name, start, end))
    return sorted(result, key=lambda r: r[1])


def find(text: str, names: Iterable[str] = ()) -> list[str]:
    """Known terms and the given names that `text` mentions, each once."""
    return list(dict.fromkeys(name for name, _, _ in locate(text, names)))


@dataclass
class Reading:
    """What a requirement asks for. One name of each group is enough, every group
    is needed, and nothing in `unread` can be judged."""

    groups: list[list[str]] = field(default_factory=list)
    unread: list[str] = field(default_factory=list)
    # Names in the groups that are neither known terms nor the owner's skills.
    strange: set[str] = field(default_factory=set)
    # One phrase without any known term, which the owner may explain by a link.
    single: bool = False


@dataclass
class _Part:
    joint: str  # how it is joined to the part before: "", any, comma or all
    names: list[str]  # known terms and unknown names, in reading order
    strange: set[str]
    starts: bool  # begins with a name, so that "or" can join it
    ends: bool
    text: str


JOINT = Search(
    r"(?P<any>\band/or\b|\bor\b)|(?P<comma>,)"
    r"|(?P<all>\b(?:and|plus|as well as|along with|together with|in addition to)\b"
    r"|[;/&|()\[\]:]|(?<=\s)[+-](?=\s)|[.!?](?=\s|$))",
)
TOKEN = re.compile(r"\x00\d+\x00|[^\W_]+(?:['.+#-]*[^\W_]+)*")
# "or equivalent" and "preferred" name nothing new.
FILLER = re.compile(
    r"(?:(?:an? |any |other |some )?(?:equivalents?|similar|comparable|more|better|higher|bonus|etc)\b.*"
    r"|(?:is |are )?(?:an? )?(?:nice|good)[ -]to[ -]haves?"
    r"|(?:is |are )?(?:required|preferred|preferably|ideally|mandatory|desirable|a must))",
    re.IGNORECASE,
)
MARK = re.compile("\x00(\\d+)\x00")
SUCH_AS = re.compile(r"\b(?:e\.g|i\.e)\.", re.IGNORECASE)
AMOUNT = re.compile(r"(?:at least |minimum )?\d+\+? \w+", re.IGNORECASE)


@lru_cache(maxsize=4096)
def _ordinary(word: str) -> bool:
    pieces = re.split(r"[^\w]+", word.lower())
    return all(p.isdecimal() or p in REQUIREMENT_WORDS for p in pieces if p)


def _part(joint: str, marked: str, terms: list[str]) -> _Part:
    names: list[str] = []
    strange: set[str] = set()
    tokens = TOKEN.findall(marked)
    is_name = []
    for token in tokens:
        known = token[0] == "\x00"
        if known:
            names.append(terms[int(token.strip("\x00"))])
        elif not _ordinary(token):
            names.append(token)
            strange.add(token)
        is_name.append(known or token in strange)
    text = MARK.sub(lambda m: terms[int(m[1])], marked) if "\x00" in marked else marked
    return _Part(
        joint,
        names,
        strange,
        bool(is_name and is_name[0]),
        bool(is_name and is_name[-1]),
        text,
    )


def _parts(text: str, names: Iterable[str]) -> list[_Part]:
    flat = " ".join(text.replace("\x00", " ").split())
    if not flat.isascii():
        flat = re.sub("[‘’]", "'", re.sub("[‐‑‒–—−]", "-", flat))
    if "." in flat:
        flat = SUCH_AS.sub("such as", flat)
    terms: list[str] = []
    marked, end = "", 0
    # Terms such as "CI/CD" and "A/B testing" must not be split.
    for name, start, stop in locate(flat, names):
        if start >= end:
            marked += flat[end:start] + f"\x00{len(terms)}\x00"
            terms.append(name)
            end = stop
    marked += flat[end:]
    result: list[_Part] = []
    joint, last = "", 0
    for m in [*JOINT.finditer(marked), None]:
        piece = marked[last : m.start() if m else None].strip(" -")
        if piece:
            result.append(_part(joint, piece, terms))
            joint = ""
        if m:
            # In ", or" and ", and" the word decides, not the comma.
            how = m.lastgroup or ""
            joint = how if not joint or joint == "comma" else joint
            last = m.end()
    return result


def read(text: str, names: Iterable[str] = ()) -> Reading:
    """Account for every part of a requirement, so that nothing is dropped.
    "or" makes a choice only where it directly joins names: "Python, Go or Rust"
    is one group, "Python and Go, or equivalent" is two."""
    parts = _parts(text, names)
    # Step 1: which parts are options of the part before them.
    option = [False] * len(parts)
    for i, part in enumerate(parts):
        if part.joint != "any" or not i or not (part.starts and parts[i - 1].ends):
            continue
        option[i] = True
        j = i - 1
        while (
            j
            and parts[j].joint == "comma"
            and len(parts[j].names) == 1
            and parts[j].starts
            and parts[j].ends
            and parts[j - 1].ends
        ):
            option[j] = True
            j -= 1
    # Step 2: every name goes into a group, every other part is unread.
    result = Reading()
    result.single = len(parts) == 1 and set(parts[0].names) <= parts[0].strange
    for i, part in enumerate(parts):
        result.strange |= part.strange
        if part.names:
            rest = part.names
            if option[i]:
                result.groups[-1].append(rest[0])
                rest = rest[1:]
            result.groups += [[n] for n in rest]
            continue
        amount = i + 1 < len(parts) and parts[i + 1].joint == "any"
        if (
            FILLER.fullmatch(part.text)
            or not re.search(r"[^\W\d_]", part.text)
            or part.joint == "any"  # "for training or serving"
            or (amount and AMOUNT.fullmatch(part.text))  # "3 years or more of"
        ):
            continue
        result.unread.append(part.text)
    return result
