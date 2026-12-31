import torch


def masked_mean(tokens: torch.Tensor, mask: torch.Tensor) -> torch.Tensor:
    """Average the real tokens of each sequence: (B, T, D) and (B, T) -> (B, D)."""
    keep = mask.unsqueeze(-1)  # (B, T, 1)
    total = tokens.masked_fill(~keep, 0.0).sum(dim=1)  # (B, D)
    count = keep.sum(dim=1).clamp(min=1)  # (B, 1)
    return total / count
