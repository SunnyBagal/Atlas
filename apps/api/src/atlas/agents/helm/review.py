"""Pure weekly facts. They count outcomes and time, never the owner."""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any


@dataclass(frozen=True)
class Work:
    id: str
    title: str
    status: str
    planned: bool = False
    due_on: date | None = None
    done_on: date | None = None
    estimate: int | None = None
    logged: int = 0
    goal_id: str | None = None
    goal_title: str | None = None
    evidence: str | None = None


def facts(week: date, work: Sequence[Work]) -> dict[str, Any]:
    """`week` is a Monday. `logged` counts only minutes of this week.

    A commitment is a task due in the week. It is met when done by its due date.
    Carried means planned in an accepted plan and not finished by Sunday.
    """
    last = week + timedelta(days=6)

    def finished(w: Work) -> bool:
        return w.done_on is not None and w.done_on <= last

    done = [w for w in work if w.done_on and week <= w.done_on <= last]
    planned = [w for w in work if w.planned]
    promised = [
        w
        for w in work
        if w.due_on and week <= w.due_on <= last and w.status != "dropped"
    ]
    goals: dict[str, dict[str, Any]] = {}
    for w in sorted(done, key=lambda w: (w.goal_title or "", w.done_on, w.id)):
        if w.goal_id:
            goal = goals.setdefault(
                w.goal_id,
                {
                    "goal_id": w.goal_id,
                    "title": w.goal_title,
                    "completed": 0,
                    "evidence": [],
                },
            )
            goal["completed"] += 1
            goal["evidence"].append(
                {"title": f"{w.title}: {w.evidence}", "ref": f"task:{w.id}"}
            )
    return {
        "planned": len(planned),
        "completed": len(done),
        "carried": sum(not finished(w) and w.status != "dropped" for w in planned),
        "estimated_minutes": sum(w.estimate or 0 for w in done),
        "actual_minutes": sum(w.logged for w in work),
        "commitments_met": sum(
            w.done_on is not None and w.done_on <= w.due_on  # type: ignore[operator]
            for w in promised
        ),
        "commitments_total": len(promised),
        "by_goal": list(goals.values()),
    }
