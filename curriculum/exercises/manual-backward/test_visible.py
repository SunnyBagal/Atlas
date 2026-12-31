import torch

from submission import loss_and_grads

X = torch.tensor([[1.0, 2.0], [3.0, -1.0]])
Y = torch.tensor([[1.0], [2.0]])
W1 = torch.tensor([[1.0, -1.0], [1.0, 0.0]])
B1 = torch.tensor([0.0, 2.0])
W2 = torch.tensor([[1.0], [2.0]])
B2 = torch.tensor([0.0])
# z = [[3, 1], [2, -1]], h = [[3, 1], [2, 0]], p = [[5], [2]], p - y = [[4], [0]]


def test_loss_value() -> None:
    with torch.no_grad():
        loss, _ = loss_and_grads(X, Y, W1, B1, W2, B2)
    assert float(loss) == 8.0, f"errors are 4 and 0, so the loss is 16 / 2 = 8, got {float(loss)}"


def test_small_network() -> None:
    expected = {
        "W1": [[4.0, 8.0], [8.0, 16.0]],
        "b1": [4.0, 8.0],
        "W2": [[12.0], [4.0]],
        "b2": [4.0],
    }
    with torch.no_grad():
        _, grads = loss_and_grads(X, Y, W1, B1, W2, B2)
    assert grads.keys() == expected.keys(), f"expected keys {sorted(expected)}, got {sorted(grads)}"
    for name, value in expected.items():
        assert grads[name].tolist() == value, f"{name}: expected {value}, got {grads[name].tolist()}"
