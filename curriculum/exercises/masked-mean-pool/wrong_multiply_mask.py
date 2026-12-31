"""Multiplies by the mask, so nan or inf in the padding contaminates the sum."""
import torch


def masked_mean(tokens, mask):
    keep = mask.unsqueeze(-1).to(tokens.dtype)
    return (tokens * keep).sum(dim=1) / keep.sum(dim=1).clamp(min=1)
