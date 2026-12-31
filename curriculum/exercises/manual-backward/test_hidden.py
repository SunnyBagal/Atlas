import torch
from torch.overrides import TorchFunctionMode

from submission import loss_and_grads

NAMES = ("W1", "b1", "W2", "b2")


def _problem(n: int, d: int, h: int, k: int, seed: int) -> tuple[torch.Tensor, torch.Tensor, list[torch.Tensor]]:
    g = torch.Generator().manual_seed(seed)
    make = lambda *shape: torch.randn(*shape, generator=g, dtype=torch.float64)
    return make(n, d), make(n, k), [make(d, h), make(h), make(h, k), make(k)]


def _autograd(x: torch.Tensor, y: torch.Tensor, params: list[torch.Tensor]) -> tuple[torch.Tensor, list[torch.Tensor]]:
    W1, b1, W2, b2 = leaves = [p.clone().requires_grad_() for p in params]
    loss = (((x @ W1 + b1).relu() @ W2 + b2 - y) ** 2).mean()
    return loss.detach(), list(torch.autograd.grad(loss, leaves))


def test_matches_autograd() -> None:
    for seed, shape in enumerate([(4, 3, 5, 1), (4, 3, 5, 2), (1, 2, 3, 4), (6, 6, 6, 6)]):
        x, y, params = _problem(*shape, seed=seed)
        loss, reference = _autograd(x, y, params)
        with torch.no_grad():
            got_loss, grads = loss_and_grads(x, y, *params)
        assert torch.allclose(got_loss, loss), f"wrong loss for N, D, H, K = {shape}"
        for name, expected in zip(NAMES, reference):
            assert grads[name].shape == expected.shape, f"{name}: wrong shape for N, D, H, K = {shape}"
            assert torch.allclose(grads[name], expected), f"{name}: wrong values for N, D, H, K = {shape}"


def test_inactive_units() -> None:
    x = torch.tensor([[1.0]])
    W1, b1 = torch.tensor([[1.0, -1.0, 2.0]]), torch.tensor([-1.0, 0.0, 0.0])  # z = [0, -1, 2]
    W2, b2 = torch.ones(3, 1), torch.zeros(1)
    with torch.no_grad():
        _, grads = loss_and_grads(x, torch.zeros(1, 1), W1, b1, W2, b2)
    assert grads["b1"].tolist() == [0.0, 0.0, 4.0], "units with z = 0 or z < 0 should receive no gradient"


def test_gradient_shapes() -> None:
    x, y, params = _problem(5, 2, 3, 4, seed=9)
    with torch.no_grad():
        loss, grads = loss_and_grads(x, y, *params)
    assert loss.ndim == 0, f"loss should be a scalar, got shape {tuple(loss.shape)}"
    for name, param in zip(NAMES, params):
        assert grads[name].shape == param.shape, f"{name}: gradient and parameter shapes differ"


def test_inputs_unchanged() -> None:
    x, y, params = _problem(3, 2, 2, 2, seed=4)
    before = [t.clone() for t in (x, y, *params)]
    with torch.no_grad():
        loss_and_grads(x, y, *params)
    assert all(torch.equal(a, b) for a, b in zip(before, (x, y, *params))), "an input was modified"


def test_no_autograd() -> None:
    class Watch(TorchFunctionMode):
        """Notes whether any torch call returns a tensor that requires a gradient."""

        recorded = False

        def __torch_function__(self, func, types, args=(), kwargs=None):
            out = func(*args, **(kwargs or {}))
            for item in out if isinstance(out, (tuple, list)) else (out,):
                if isinstance(item, torch.Tensor) and item.requires_grad:
                    self.recorded = True
            return out

    x, y, params = _problem(3, 2, 4, 2, seed=6)
    with torch.no_grad(), Watch() as watch:
        loss_and_grads(x, y, *params)
    assert not watch.recorded, "a tensor required gradients: write the backward pass out without autograd"
