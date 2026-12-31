"""Differentiable, but weights every example equally instead of every group."""
import torch


def balanced_loss(
    pred: torch.Tensor,
    target: torch.Tensor,
    group: torch.Tensor,
    params: list[torch.Tensor],
    weight: float,
) -> torch.Tensor:
    """Mean of per-group mean squared errors, plus weight times the sum of squared parameters."""
    losses = []
    for g in group.unique():
        members = group == g
        losses.append(((pred[members] - target[members]) ** 2).mean())
    group_loss = ((pred - target) ** 2).mean()

    penalty = 0.0
    for p in params:
        penalty = penalty + p.pow(2).sum()

    return group_loss + weight * penalty
