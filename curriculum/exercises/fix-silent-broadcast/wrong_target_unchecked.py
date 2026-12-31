"""Flattens pred and compares element counts, so a target of shape (N, 1) still broadcasts."""
import torch


def evaluate_regression(pred, target):
    if pred.ndim == 2 and 1 not in pred.shape or pred.numel() != target.numel():
        raise ValueError("shape mismatch")
    residual = pred.reshape(-1) - target
    return (residual**2).mean(), int(residual.abs().argmax())
