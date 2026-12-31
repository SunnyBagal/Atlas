import copy

import torch
import torch.nn.functional as F
from torch import nn

from submission import fit


def _batches(sizes: tuple[int, ...], seed: int) -> list[tuple[torch.Tensor, torch.Tensor]]:
    g = torch.Generator().manual_seed(seed)
    return [(torch.randn(n, 3, generator=g), torch.randint(0, 2, (n,), generator=g)) for n in sizes]


class Probe(nn.Module):
    """A linear classifier that records the mode and grad state of every call."""

    def __init__(self) -> None:
        super().__init__()
        self.linear = nn.Linear(3, 2)
        self.calls: list[tuple[bool, bool]] = []

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        self.calls.append((self.training, torch.is_grad_enabled()))
        return self.linear(x)


def test_modes_over_several_epochs() -> None:
    model = Probe()
    model.eval()
    fit(model, _batches((4, 4), seed=1), _batches((4,), seed=2), lr=0.1, epochs=3)
    modes = [training for training, _ in model.calls]
    assert modes == [True, True, False] * 3, "each epoch should train in training mode and validate in eval mode"


def test_ignores_leftover_gradients() -> None:
    torch.manual_seed(0)
    clean = nn.Linear(3, 2)
    dirty = copy.deepcopy(clean)
    for p in dirty.parameters():
        p.grad = torch.full_like(p, 10.0)
    batches = _batches((4, 4), seed=1)
    fit(clean, batches, batches, lr=0.5, epochs=2)
    fit(dirty, batches, batches, lr=0.5, epochs=2)
    assert torch.allclose(clean.weight, dirty.weight), "gradients left on the model changed the result"


def test_validation_changes_nothing() -> None:
    torch.manual_seed(0)
    first = nn.Sequential(nn.Linear(3, 4), nn.BatchNorm1d(4), nn.ReLU(), nn.Linear(4, 2))
    second = copy.deepcopy(first)
    train = _batches((6, 6), seed=1)
    shifted = [(x + 50, y) for x, y in _batches((6,), seed=3)]
    fit(first, train, _batches((6,), seed=2), lr=0.1, epochs=2)
    fit(second, train, shifted, lr=0.1, epochs=2)
    for (name, a), b in zip(first.state_dict().items(), second.state_dict().values()):
        assert torch.equal(a, b), f"{name} depends on the validation data"


def test_validation_records_no_graph() -> None:
    model = Probe()
    fit(model, _batches((4,), seed=1), _batches((4,), seed=2), lr=0.1, epochs=2)
    enabled = [grad for _, grad in model.calls]
    assert enabled == [True, False, True, False], "gradients should be recorded for training only"


def test_losses_weight_examples_equally() -> None:
    torch.manual_seed(0)
    model = nn.Linear(3, 2)
    train, val = _batches((5, 1), seed=4), _batches((7, 2, 1), seed=5)
    frozen = copy.deepcopy(model)
    history = fit(model, train, val, lr=0.0, epochs=2)
    assert len(history) == 2, f"expected one dict per epoch, got {len(history)}"
    for key, batches in (("train_loss", train), ("val_loss", val)):
        x, y = torch.cat([b[0] for b in batches]), torch.cat([b[1] for b in batches])
        expected = F.cross_entropy(frozen(x), y).item()
        assert abs(history[0][key] - expected) < 1e-5, f"{key} should be the mean over examples"
