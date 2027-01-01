"""The text of a shared review or plan, as the owner reads it before the approval."""

import re
from typing import Any

from atlas.core.secrets import mask

REVIEW = {
    "question": "Research question",
    "background": "Background",
    "method": "Method",
    "data": "Data",
    "baselines": "Baselines",
    "metrics": "Metrics",
    "assumptions": "Assumptions",
    "limitations": "Limitations",
    "critique": "My critique",
    "replication": "How to repeat it",
}
PLAN = {
    "hypothesis": "Hypothesis",
    "falsified_by": "Wrong if",
    "metric": "Metric",
    "baselines": "Compared with",
    "controls": "Controls",
    "data_source": "Data",
    "analysis_plan": "Analysis",
    "success_rule": "Success rule",
    "failure_rule": "Failure rule",
}
BASIS = {
    "full_text": "the full text",
    "abstract": "the abstract only",
    "metadata": "the title and authors only",
}


def line(text: Any) -> str:
    """One masked line. Markdown signs are escaped, so that nothing is hidden from the
    owner: a link, for example, shows its address."""
    return re.sub(r"([\\`*_\[\]<>#|~&])", r"\\\1", " ".join(mask(str(text)).split()))


def number(value: Any) -> str:
    return (
        str(int(value))
        if isinstance(value, float) and value.is_integer()
        else str(value)
    )


def named(data: dict, labels: dict[str, str]) -> list[str]:
    return [
        part
        for key, label in labels.items()
        if str(data[key]).strip()
        for part in ("", f"**{label}:** {line(data[key])}")
    ]


def quote(e: dict) -> str:
    place = "page unknown" if e["page"] is None else f"page {e['page']}"
    if e["section"]:
        place += f", {line(e['section'])}"
    return f'{e["relation"]}: "{line(e["quote"])}" ({line(e["paper_title"])}, {place})'


def result(r: dict) -> list[str]:
    value = "no value" if r["value"] is None else number(r["value"])
    text = f"- **{line(r['metric'])}:** {value}"
    if r["unit"]:
        text += f" {line(r['unit'])}"
    about = [
        f"{label} {line(r[key])}"
        for key, label in (
            ("dataset", "dataset"),
            ("split", "split"),
            ("n", "n ="),
            ("baseline", "compared with"),
        )
        if r[key] is not None and r[key] != ""
    ]
    if about:
        text += f" ({', '.join(about)})"
    return [text] + ([f"  - {quote(r['evidence'])}"] if r["evidence"] else [])


def review(data: dict) -> str:
    paper = data["paper"]
    year = f" ({paper['year']})" if paper["year"] else ""
    lines = [f"# Review: {line(paper['title'])}{year}"]
    lines += ["", f"Based on {BASIS[data['basis']]}."]
    lines += named(data, REVIEW)
    if data["claims"]:
        lines += ["", "## Claims"]
        for c in data["claims"]:
            by = "the authors" if c["by"] == "authors" else "the reviewer"
            lines += [
                "",
                f"- **{line(c['text'])}** ({c['kind']} of {by}, {c['stance']})",
            ]
            lines += [f"  - {quote(e)}" for e in c["evidence"]]
            if not c["evidence"]:
                lines.append("  - No quote")
    if data["results"]:
        lines += ["", "## Results", ""]
        lines += [part for r in data["results"] for part in result(r)]
    return "\n".join(lines) + "\n"


def plan(data: dict, papers: list[dict]) -> str:
    lines = [f"# Plan: {line(data['title'])}", "", "Locked before the first run."]
    lines += named(data, PLAN)
    if data["seeds"]:
        lines += ["", f"**Seeds:** {', '.join(map(str, data['seeds']))}"]
    if data["estimate_minutes"] is not None:
        lines += ["", f"**Estimate:** {data['estimate_minutes']} min"]
    if papers:
        lines += ["", "## Papers", ""] + [f"- {line(p['title'])}" for p in papers]
    if data["deviations"]:
        lines += ["", "## Changes after the lock", ""]
        lines += [f"- {d['at'][:10]}: {line(d['text'])}" for d in data["deviations"]]
    lines += ["", f"Checksum of the plan: {data['plan_sha256']}"]
    return "\n".join(lines) + "\n"
