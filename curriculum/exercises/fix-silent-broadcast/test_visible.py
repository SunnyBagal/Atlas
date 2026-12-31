import torch

from submission import evaluate_regression


def test_perfect_predictions_have_zero_loss() -> None:
    target = torch.tensor([0.0, 1.0, 2.0, 3.0])
    mse, _ = evaluate_regression(target.reshape(4, 1), target)
    assert float(mse) == 0.0, f"predictions equal the targets, so the loss should be 0, got {float(mse)}"


def test_known_example() -> None:
    pred = torch.tensor([[1.0], [2.0], [4.0]])
    target = torch.tensor([1.0, 2.0, 3.0])
    mse, worst = evaluate_regression(pred, target)
    assert abs(float(mse) - 1 / 3) < 1e-6, f"squared errors are 0, 0, 1, so mse is 1/3, got {float(mse)}"
    assert worst == 2, f"only example 2 has an error, got worst={worst}"
