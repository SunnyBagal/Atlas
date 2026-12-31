"""Fixes the arithmetic but lets other shapes broadcast and other dtypes through."""
import torch


def frame_change(prev: torch.Tensor, curr: torch.Tensor, threshold: int = 25) -> tuple[float, float]:
    """Return (mean absolute difference, fraction of elements that changed by more than threshold)."""
    diff = (curr.to(torch.int16) - prev.to(torch.int16)).abs()
    mean_change = diff.float().mean()
    changed_fraction = (diff > threshold).float().mean()
    return float(mean_change), float(changed_fraction)
