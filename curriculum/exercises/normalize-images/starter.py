import torch


def normalize_images(
    images: torch.Tensor,
    mean: list[float],
    std: list[float],
    dtype: torch.dtype = torch.float32,
) -> torch.Tensor:
    """Convert uint8 (B, H, W, C) images to normalised (B, C, H, W) floats."""
    raise NotImplementedError
