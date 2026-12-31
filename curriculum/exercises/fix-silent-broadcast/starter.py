import torch


def evaluate_regression(pred: torch.Tensor, target: torch.Tensor) -> tuple[torch.Tensor, int]:
    """Return (mean squared error, index of the example with the largest absolute error)."""
    residual = pred - target
    mse = (residual**2).mean()
    worst = int(residual.abs().argmax())
    return mse, worst
