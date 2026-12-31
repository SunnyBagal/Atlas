import torch

from submission import balanced_loss


def test_value() -> None:
    pred = torch.tensor([1.0, 2.0, 5.0, 5.0], requires_grad=True)
    target = torch.tensor([0.0, 2.0, 2.0, 4.0])
    w = torch.tensor([1.0, 2.0], requires_grad=True)
    loss = balanced_loss(pred, target, torch.tensor([0, 0, 1, 1]), [w], weight=0.1)
    assert abs(loss.item() - 3.25) < 1e-6, f"(0.5 + 5.0) / 2 + 0.1 * 5 = 3.25, got {loss.item()}"


def test_prediction_gets_a_gradient() -> None:
    pred = torch.tensor([1.0, 2.0], requires_grad=True)
    loss = balanced_loss(pred, torch.zeros(2), torch.tensor([0, 1]), [], weight=0.0)
    assert loss.requires_grad, "the loss is not connected to pred"
    loss.backward()
    assert pred.grad is not None, "backward() ran but pred received no gradient"
