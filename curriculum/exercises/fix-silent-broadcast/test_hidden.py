import torch

from submission import evaluate_regression


def _raises_value_error(pred: torch.Tensor, target: torch.Tensor) -> bool:
    try:
        evaluate_regression(pred, target)
    except ValueError:
        return True
    return False


def test_matches_a_plain_loop() -> None:
    generator = torch.Generator().manual_seed(7)
    for n in (2, 5, 16):
        pred = torch.randn(n, 1, generator=generator)
        target = torch.randn(n, generator=generator)
        errors = [float(pred[i, 0]) - float(target[i]) for i in range(n)]
        mse, worst = evaluate_regression(pred, target)
        assert mse.ndim == 0, f"mse should be a scalar tensor, got shape {tuple(mse.shape)}"
        expected = sum(e * e for e in errors) / n
        assert abs(float(mse) - expected) < 1e-5, f"N={n}: mse should average over N examples"
        assert type(worst) is int, f"worst should be an int, got {type(worst).__name__}"
        expected_worst = max(range(n), key=lambda i: abs(errors[i]))
        assert worst == expected_worst, f"N={n}: wrong index for the largest absolute error"


def test_batch_of_one() -> None:
    mse, worst = evaluate_regression(torch.tensor([[3.0]]), torch.tensor([1.0]))
    assert float(mse) == 4.0 and worst == 0, "a batch with one example should work"


def test_one_dimensional_predictions() -> None:
    mse, worst = evaluate_regression(torch.tensor([1.0, 5.0]), torch.tensor([1.0, 2.0]))
    assert float(mse) == 4.5 and worst == 1, "pred of shape (N,) is part of the contract"


def test_mismatched_lengths_raise() -> None:
    assert _raises_value_error(torch.zeros(4, 1), torch.zeros(1)), "one target for four predictions must raise"
    assert _raises_value_error(torch.zeros(1, 1), torch.zeros(4)), "four targets for one prediction must raise"


def test_two_columns_raise() -> None:
    assert _raises_value_error(torch.zeros(4, 2), torch.zeros(8)), "pred with two columns must raise, not be flattened"
    assert _raises_value_error(torch.zeros(4, 4), torch.zeros(4)), "a square pred must raise, not broadcast"


def test_other_layouts_raise() -> None:
    assert _raises_value_error(torch.zeros(4), torch.zeros(4, 1)), "target of shape (N, 1) must raise"
    assert _raises_value_error(torch.zeros(4, 1), torch.zeros(4, 1)), "target must have shape (N,), even if pred is (N, 1)"
    assert _raises_value_error(torch.zeros(1, 4), torch.zeros(4)), "pred of shape (1, N) must raise"


def test_gradient_reaches_each_prediction() -> None:
    pred = torch.tensor([[1.0], [2.0], [5.0]], requires_grad=True)
    target = torch.tensor([0.0, 2.0, 3.0])
    mse, _ = evaluate_regression(pred, target)
    mse.backward()
    expected = torch.tensor([[2 / 3], [0.0], [4 / 3]])
    assert pred.grad is not None, "no gradient reached pred"
    assert torch.allclose(pred.grad, expected), "each prediction's gradient should depend on its own target only"
