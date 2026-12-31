"""Flattens both inputs without checking them, so other mismatches still broadcast."""
import torch


def evaluate_regression(pred, target):
    residual = pred.reshape(-1) - target.reshape(-1)
    return (residual**2).mean(), int(residual.abs().argmax())
