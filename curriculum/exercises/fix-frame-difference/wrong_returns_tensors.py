"""Returns zero-dimensional tensors instead of Python floats."""
import torch


def frame_change(prev: torch.Tensor, curr: torch.Tensor, threshold: int = 25) -> tuple[float, float]:
    """Return (mean absolute difference, fraction of elements that changed by more than threshold)."""
    if prev.shape != curr.shape:
        raise ValueError(f"shapes differ: {prev.shape} and {curr.shape}")
    if prev.dtype != torch.uint8 or curr.dtype != torch.uint8:
        raise ValueError(f"expected uint8 frames, got {prev.dtype} and {curr.dtype}")
    diff = (curr.to(torch.int16) - prev.to(torch.int16)).abs()
    mean_change = diff.float().mean()
    changed_fraction = (diff > threshold).float().mean()
    return mean_change, changed_fraction
