"""Only a stored comparison is authoritative for a release decision."""

from typing import Literal

from atlas.core.models import Evidence, Finding, RunResult


class LensReply(RunResult):
    decision: Literal["pass", "block", "inconclusive"] | None = None


def grounded(comparison, reply=None):
    if comparison is None:
        return RunResult(
            summary="inconclusive — No run artifact is attached. Open [Compare](/lens/compare) and attach a comparison to check the locked gate.",
            uncertainties=["No run artifact is attached."],
        )
    gate = comparison["gate"]
    verdict = gate["decision"]
    reasons = "\n".join(gate["reasons"])
    finding = verdict + "\n" + reasons
    id = str(comparison["id"])
    ref = "/lens/compare?comparison_id=" + id
    counts = comparison["counts"]
    summary = f"{finding}\n\n{comparison['matched']} matched of {comparison['eligible']} eligible. {counts['regressed']} regressed, {comparison['candidate_lost']} lost candidate answers. [Compare]({ref})"
    uncertainties = []
    if reply is None or reply.decision != verdict:
        uncertainties.append(
            "Model text was discarded because it did not confirm the stored gate decision."
        )
    # Free-form recommendations cannot supersede a gate, even if the enum agrees.
    return RunResult(
        summary=summary,
        findings=[Finding(text=finding, evidence_ids=[id])],
        evidence=[
            Evidence(
                id=id,
                kind="comparison",
                label="Stored evaluation gate",
                ref=ref,
                quote=finding,
            )
        ],
        uncertainties=uncertainties,
    )
