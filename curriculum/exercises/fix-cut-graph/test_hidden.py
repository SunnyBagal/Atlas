import torch

from submission import balanced_loss


def _setup() -> tuple[torch.Tensor, torch.Tensor, torch.Tensor, torch.Tensor]:
    g = torch.Generator().manual_seed(2)
    x = torch.randn(7, 3, generator=g, dtype=torch.float64)
    target = torch.randn(7, generator=g, dtype=torch.float64)
    w = torch.randn(3, generator=g, dtype=torch.float64).requires_grad_()
    return x, target, torch.tensor([4, 4, 4, 4, 9, 9, 2]), w


def test_prediction_gradient_is_correct() -> None:
    pred = torch.tensor([1.0, 3.0, 2.0], requires_grad=True)
    balanced_loss(pred, torch.zeros(3), torch.tensor([0, 0, 1]), [], weight=0.0).backward()
    assert pred.grad is not None, "pred received no gradient"
    assert torch.allclose(pred.grad, torch.tensor([0.5, 1.5, 2.0])), f"wrong gradient {pred.grad.tolist()}"


def test_penalty_gradient() -> None:
    pred = torch.zeros(2, requires_grad=True)
    w, b = torch.tensor([1.0, -2.0], requires_grad=True), torch.tensor(3.0, requires_grad=True)
    balanced_loss(pred, torch.zeros(2), torch.tensor([0, 1]), [w, b], weight=0.5).backward()
    assert w.grad is not None and b.grad is not None, "the penalty is in the value but not in the gradient"
    assert w.grad.tolist() == [1.0, -2.0] and float(b.grad) == 3.0, "d/dp of 0.5 * p**2 should be p"


def test_unequal_groups() -> None:
    pred = torch.tensor([0.0, 0.0, 0.0, 2.0], requires_grad=True)
    loss = balanced_loss(pred, torch.zeros(4), torch.tensor([7, 7, 7, 3]), [], weight=0.0)
    assert float(loss) == 2.0, f"group losses are 0 and 4, so the balanced loss is 2, got {float(loss)}"


def test_without_parameters() -> None:
    loss = balanced_loss(torch.tensor([2.0], requires_grad=True), torch.zeros(1), torch.tensor([0]), [], weight=1.0)
    assert isinstance(loss, torch.Tensor) and loss.ndim == 0, "expected a scalar tensor"
    assert float(loss) == 4.0, f"expected 4.0, got {float(loss)}"


def test_finite_differences() -> None:
    x, target, group, w = _setup()
    compute = lambda v: balanced_loss(x @ v, target, group, [v], weight=0.3)
    compute(w).backward()
    assert w.grad is not None, "w received no gradient"
    eps = 1e-6
    for i in range(3):
        step = torch.zeros(3, dtype=torch.float64)
        step[i] = eps
        slope = (float(compute(w.detach() + step)) - float(compute(w.detach() - step))) / (2 * eps)
        assert abs(float(w.grad[i]) - slope) < 1e-5, f"w[{i}]: autograd and a finite difference disagree"
