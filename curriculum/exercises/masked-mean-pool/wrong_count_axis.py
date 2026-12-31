"""Drops the reduced axis of the count, so B lines up with D."""
import torch


def masked_mean(tokens, mask):
    total = tokens.masked_fill(~mask.unsqueeze(-1), 0.0).sum(dim=1)
    return total / mask.sum(dim=1).clamp(min=1)
