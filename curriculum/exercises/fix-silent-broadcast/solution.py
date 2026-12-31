import torch


def evaluate_regression(pred: torch.Tensor, target: torch.Tensor) -> tuple[torch.Tensor, int]:
    """Return (mean squared error, index of the example with the largest absolute error)."""
    if pred.ndim == 2 and pred.shape[1] == 1:
        pred = pred.squeeze(1)
    if pred.ndim != 1 or pred.shape != target.shape:
        raise ValueError(f"expected matching (N,) shapes, got {pred.shape} and {target.shape}")
    residual = pred - target
    mse = (residual**2).mean()
    worst = int(residual.abs().argmax())
    return mse, worst
