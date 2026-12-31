"""Divides by the padded length T instead of the number of real tokens."""
import torch


def masked_mean(tokens, mask):
    return tokens.masked_fill(~mask.unsqueeze(-1), 0.0).mean(dim=1)
