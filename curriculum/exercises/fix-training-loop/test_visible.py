import copy

import torch
import torch.nn.functional as F
from torch import nn

from submission import fit


def _batches(sizes: tuple[int, ...], seed: int) -> list[tuple[torch.Tensor, torch.Tensor]]:
    g = torch.Generator().manual_seed(seed)
    return [(torch.randn(n, 3, generator=g), torch.randint(0, 2, (n,), generator=g)) for n in sizes]


def test_updates_match_plain_sgd() -> None:
    torch.manual_seed(0)
    model = nn.Linear(3, 2)
    reference = copy.deepcopy(model)
    batches = _batches((4, 4), seed=1)
    for x, y in batches:
        grads = torch.autograd.grad(F.cross_entropy(reference(x), y), list(reference.parameters()))
        with torch.no_grad():
            for p, g in zip(reference.parameters(), grads):
                p -= 0.5 * g
    fit(model, batches, batches, lr=0.5, epochs=1)
    assert torch.allclose(model.weight, reference.weight, atol=1e-6), "the weights differ from two plain SGD steps"


def test_validation_uses_eval_mode() -> None:
    modes = []

    class Probe(nn.Linear):
        def forward(self, x: torch.Tensor) -> torch.Tensor:
            modes.append(self.training)
            return super().forward(x)

    fit(Probe(3, 2), _batches((4,), seed=1), _batches((4,), seed=2), lr=0.1, epochs=1)
    assert modes == [True, False], f"expected training mode, then eval mode; model.training was {modes}"
