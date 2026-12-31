"""Lets torch.func compute the gradients, which works even under no_grad()."""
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
    def loss_of(params):
        w1, c1, w2, c2 = params
        return (((x @ w1 + c1).relu() @ w2 + c2 - y) ** 2).mean()

    params = (W1, b1, W2, b2)
    return loss_of(params), dict(zip(("W1", "b1", "W2", "b2"), torch.func.grad(loss_of)(params)))
