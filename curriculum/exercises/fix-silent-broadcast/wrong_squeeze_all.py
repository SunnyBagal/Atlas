"""Uses squeeze() with no axis, which also removes the batch axis when N is 1."""
import torch


def evaluate_regression(pred, target):
    pred = pred.squeeze()
    if pred.shape != target.shape:
        raise ValueError("shape mismatch")
    residual = pred - target
    return (residual**2).mean(), int(residual.abs().argmax())
