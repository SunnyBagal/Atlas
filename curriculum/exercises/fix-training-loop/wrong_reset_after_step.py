"""Resets after step(), so gradients present at the start are used once."""
import torch
import torch.nn.functional as F
from torch import nn

Batches = list[tuple[torch.Tensor, torch.Tensor]]


def fit(model: nn.Module, train_batches: Batches, val_batches: Batches, lr: float, epochs: int) -> list[dict]:
    """Train with SGD and validate after each epoch."""
    optimizer = torch.optim.SGD(model.parameters(), lr=lr)
    history = []
    for _ in range(epochs):
        model.train()
        total, count = 0.0, 0
        for x, y in train_batches:
            loss = F.cross_entropy(model(x), y)
            loss.backward()
            optimizer.step()
            optimizer.zero_grad()
            total += loss.item() * len(y)
            count += len(y)
        train_loss = total / count

        total, count = 0.0, 0
        model.eval()
        with torch.no_grad():
            for x, y in val_batches:
                total += F.cross_entropy(model(x), y).item() * len(y)
                count += len(y)
        history.append({"train_loss": train_loss, "val_loss": total / count})
    return history
