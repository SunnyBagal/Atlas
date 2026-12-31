"""Divides 0 by 0 for a sequence that is all padding."""
import torch


def masked_mean(tokens, mask):
    keep = mask.unsqueeze(-1)
    return tokens.masked_fill(~keep, 0.0).sum(dim=1) / keep.sum(dim=1)
