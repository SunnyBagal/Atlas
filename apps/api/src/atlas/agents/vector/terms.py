"""Recognise skill names in free text. Pure functions, no I/O."""

import re
from collections.abc import Iterable
from functools import lru_cache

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


@lru_cache(maxsize=64)
def _pattern(names: tuple[str, ...]) -> re.Pattern[str]:
    # Longest first, so "LLM evaluation" wins over "LLM".
    options = "|".join(re.escape(n) for n in sorted(names, key=len, reverse=True))
    return re.compile(rf"(?<![\w+#])(?:{options})(?![\w+#])", re.IGNORECASE)


def locate(text: str, names: Iterable[str] = ()) -> list[tuple[str, int, int]]:
    """(term, start, end) for each known term or given name, in reading order.
    Positions refer to the text with its white space collapsed."""
    flat = " ".join(text.split())
    given = {
        n.lower(): canonical(n)
        for n in names
        if n.strip() and n.strip().capitalize() not in UNCLEAR
    }
    table = ALIASES | given
    result = [(m[0], m.start(), m.end()) for m in UNCLEAR_PATTERN.finditer(flat)]
    for hit in _pattern(tuple(sorted(table))).finditer(flat):
        word = hit[0]
        name = table[word.lower()]
        if name in CASED and word.lower() not in given and word[0].islower():
            continue
        result.append((name, hit.start(), hit.end()))
    return sorted(result, key=lambda r: r[1])


def find(text: str, names: Iterable[str] = ()) -> list[str]:
    """Known terms and the given names that `text` mentions, each once."""
    return list(dict.fromkeys(name for name, _, _ in locate(text, names)))


def alternatives(text: str, names: Iterable[str] = ()) -> list[list[str]]:
    """Groups of terms: one of each group is enough, every group is needed.
    "or" makes a choice only where it directly joins terms, so "Python, Go or
    Rust" is one group and "Python and Go, or equivalent" is two."""
    flat = " ".join(text.split())
    found = locate(text, names)
    groups: list[list[str]] = []
    commas = 0  # groups at the end that are joined by commas only
    for i, (name, start, _) in enumerate(found):
        between = flat[found[i - 1][2] : start].strip().lower() if i else ""
        if i and re.fullmatch(r",?\s*(and/)?or", between):
            merged = [t for g in groups[-1 - commas :] for t in g]
            groups[-1 - commas :] = [[*merged, name]]
            commas = 0
        else:
            commas = commas + 1 if i and between == "," else 0
            groups.append([name])
    return groups
