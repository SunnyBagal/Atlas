"""Averages the bias gradients over the batch instead of summing."""
import torch


def loss_and_grads(
    x: torch.Tensor,
    y: torch.Tensor,
    W1: torch.Tensor,
    b1: torch.Tensor,
    W2: torch.Tensor,
    b2: torch.Tensor,
) -> tuple[torch.Tensor, dict[str, torch.Tensor]]:
    """Forward and backward pass of a two-layer ReLU network, written out by hand."""
    z = x @ W1 + b1
    h = z.clamp(min=0)
    p = h @ W2 + b2
    loss = ((p - y) ** 2).mean()

    dp = 2 * (p - y) / p.numel()  # (N, K)
    dh = dp @ W2.T  # (N, H)
    dz = dh * (z > 0)  # (N, H)
    grads = {
        "W1": x.T @ dz,
        "b1": dz.mean(dim=0),
        "W2": h.T @ dp,
        "b2": dp.mean(dim=0),
    }
    return loss, grads
