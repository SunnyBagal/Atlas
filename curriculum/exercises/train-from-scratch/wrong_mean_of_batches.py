"""Averages batch means, which overweights a small last batch."""
import torch
import torch.nn.functional as F
from torch import nn

Batches = list[tuple[torch.Tensor, torch.Tensor]]


def train_epoch(model: nn.Module, batches: Batches, lr: float) -> float:
    """One epoch of plain SGD. Returns the mean training loss over examples."""
    model.train()
    total, count = 0.0, 0
    for x, y in batches:
        loss = F.cross_entropy(model(x), y)
        for p in model.parameters():
            p.grad = None
        loss.backward()
        with torch.no_grad():
            for p in model.parameters():
                if p.grad is not None:
                    p -= lr * p.grad
        total += loss.item() 
        count += len(y)
    return total / len(batches)


def evaluate(model: nn.Module, batches: Batches) -> tuple[float, float]:
    """Return (mean loss, accuracy) over all examples, without side effects."""
    was_training = model.training
    model.eval()
    total, correct, count = 0.0, 0, 0
    with torch.no_grad():
        for x, y in batches:
            logits = model(x)
            total += F.cross_entropy(logits, y).item() 
            correct += int((logits.argmax(dim=1) == y).sum())
            count += len(y)
    model.train(was_training)
    return total / len(batches), correct / count
