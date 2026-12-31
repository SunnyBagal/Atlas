import copy

import torch
import torch.nn.functional as F
from torch import nn

from submission import evaluate, train_epoch


def test_one_step() -> None:
    torch.manual_seed(0)
    model = nn.Linear(3, 2)
    before = copy.deepcopy(model)
    x, y = torch.randn(4, 3), torch.tensor([0, 1, 1, 0])
    loss = F.cross_entropy(before(x), y)
    grad = torch.autograd.grad(loss, before.weight)[0]
    returned = train_epoch(model, [(x, y)], lr=0.5)
    assert abs(returned - loss.item()) < 1e-6, f"expected the batch loss {loss.item():.4f}, got {returned}"
    assert torch.allclose(model.weight, before.weight - 0.5 * grad, atol=1e-6), "weight should move by -lr * gradient"


def test_evaluate_known_values() -> None:
    logits = torch.tensor([[2.0, 0.0], [0.0, 2.0], [2.0, 0.0], [2.0, 0.0]])
    y = torch.tensor([0, 1, 1, 0])
    loss, accuracy = evaluate(nn.Identity(), [(logits, y)])
    assert accuracy == 0.75, f"3 of 4 predictions are right, got {accuracy}"
    assert abs(loss - F.cross_entropy(logits, y).item()) < 1e-6, f"wrong loss {loss}"
