"""Adds an epsilon to every count, which biases every row slightly."""
import torch


def masked_mean(tokens, mask):
    keep = mask.unsqueeze(-1)
    return tokens.masked_fill(~keep, 0.0).sum(dim=1) / (keep.sum(dim=1) + 1e-6)
