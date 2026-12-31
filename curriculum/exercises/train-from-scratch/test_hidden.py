import copy

import torch
import torch.nn.functional as F
from torch import nn

from submission import evaluate, train_epoch


def _data(sizes: tuple[int, ...], seed: int) -> list[tuple[torch.Tensor, torch.Tensor]]:
    g = torch.Generator().manual_seed(seed)
    out = []
    for n in sizes:
        x = torch.randn(n, 2, generator=g)
        out.append((x, (x[:, 0] + x[:, 1] > 0).long()))
    return out


def _full_loss(model: nn.Module, batches: list[tuple[torch.Tensor, torch.Tensor]]) -> float:
    x, y = torch.cat([b[0] for b in batches]), torch.cat([b[1] for b in batches])
    with torch.no_grad():
        return F.cross_entropy(model(x), y).item()


def test_learns() -> None:
    torch.manual_seed(0)
    model = nn.Sequential(nn.Linear(2, 16), nn.ReLU(), nn.Linear(16, 2))
    batches = _data((32, 32, 32, 7), seed=1)
    losses = [train_epoch(model, batches, lr=0.2) for _ in range(40)]
    loss, accuracy = evaluate(model, batches)
    assert losses[-1] < 0.4 * losses[0], f"the loss barely moved: {losses[0]:.3f} to {losses[-1]:.3f}"
    assert accuracy > 0.95 and loss < 0.2, f"expected a good fit, got loss {loss:.3f}, accuracy {accuracy:.3f}"


def test_unused_parameter() -> None:
    class Partial(nn.Module):
        def __init__(self) -> None:
            super().__init__()
            self.used, self.unused = nn.Linear(2, 2), nn.Linear(2, 2)

        def forward(self, x: torch.Tensor) -> torch.Tensor:
            return self.used(x)

    model = Partial()
    before = model.unused.weight.detach().clone()
    train_epoch(model, _data((4,), seed=2), lr=0.1)
    assert torch.equal(model.unused.weight, before), "a parameter without a gradient should not change"


def test_unequal_batches() -> None:
    torch.manual_seed(0)
    model, batches = nn.Linear(2, 2), _data((6, 1, 2), seed=3)
    expected = _full_loss(model, batches)
    assert abs(evaluate(model, batches)[0] - expected) < 1e-6, "evaluate should average over examples"
    assert abs(train_epoch(model, batches, lr=0.0) - expected) < 1e-6, "train_epoch should average over examples"
    x, y = torch.cat([b[0] for b in batches]), torch.cat([b[1] for b in batches])
    accuracy = (model(x).argmax(dim=1) == y).float().mean().item()
    assert abs(evaluate(model, batches)[1] - accuracy) < 1e-6, "accuracy should be correct examples / all examples"


def test_train_epoch_sets_mode() -> None:
    model = nn.Sequential(nn.BatchNorm1d(2), nn.Linear(2, 2)).eval()
    train_epoch(model, _data((8, 8), seed=4), lr=0.1)
    seen = int(model[0].num_batches_tracked)
    assert seen == 2, f"batch norm should update on both training batches, it saw {seen}"


def test_evaluate_is_side_effect_free() -> None:
    grad_enabled = []

    class Probe(nn.Linear):
        def forward(self, x: torch.Tensor) -> torch.Tensor:
            grad_enabled.append(torch.is_grad_enabled())
            return super().forward(x)

    model = nn.Sequential(nn.BatchNorm1d(2), nn.Dropout(0.5), Probe(2, 2))
    batches = _data((8, 3), seed=5)
    for mode in (True, False):
        model.train(mode)
        before = copy.deepcopy(model.state_dict())
        first, second = evaluate(model, batches), evaluate(model, batches)
        assert first == second, "two evaluations of the same model differ"
        assert model.training is mode, "evaluate should restore the mode the model was in"
        assert all(torch.equal(a, b) for a, b in zip(before.values(), model.state_dict().values())), "evaluate changed the model"
    assert not any(grad_enabled), "evaluate should not record a graph"


def test_no_torch_optim() -> None:
    original = torch.optim.Optimizer.__init__

    def refuse(self: object, *args: object, **kwargs: object) -> None:
        raise AssertionError("write the update yourself, without torch.optim")

    torch.optim.Optimizer.__init__ = refuse
    try:
        train_epoch(nn.Linear(2, 2), _data((4,), seed=6), lr=0.1)
    finally:
        torch.optim.Optimizer.__init__ = original
