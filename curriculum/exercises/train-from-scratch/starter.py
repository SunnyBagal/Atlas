import torch
import torch.nn.functional as F
from torch import nn

Batches = list[tuple[torch.Tensor, torch.Tensor]]


def train_epoch(model: nn.Module, batches: Batches, lr: float) -> float:
    """One epoch of plain SGD. Returns the mean training loss over examples."""
    raise NotImplementedError


def evaluate(model: nn.Module, batches: Batches) -> tuple[float, float]:
    """Return (mean loss, accuracy) over all examples, without side effects."""
    raise NotImplementedError
