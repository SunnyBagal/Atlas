import torch


def masked_mean(tokens: torch.Tensor, mask: torch.Tensor) -> torch.Tensor:
    """Average the real tokens of each sequence: (B, T, D) and (B, T) -> (B, D)."""
    raise NotImplementedError
