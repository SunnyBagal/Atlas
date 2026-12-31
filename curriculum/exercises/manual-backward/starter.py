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

    raise NotImplementedError("compute the four gradients")
