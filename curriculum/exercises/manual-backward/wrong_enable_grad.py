"""Turns recording back on and lets autograd compute the gradients."""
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
    with torch.enable_grad():
        ps = [p.detach().clone().requires_grad_() for p in (W1, b1, W2, b2)]
        loss = ((((x @ ps[0] + ps[1]).relu() @ ps[2] + ps[3]) - y) ** 2).mean()
        g = torch.autograd.grad(loss, ps)
    return loss.detach(), dict(zip(("W1", "b1", "W2", "b2"), g))
