"""Adds the axis on the wrong side: (1, N) against (N, 1) is still (N, N)."""
import torch


def evaluate_regression(pred, target):
    residual = pred - target.unsqueeze(0)
    return (residual**2).mean(), int(residual.abs().argmax())
