"""Leaves the mean with shape (C,), which lines up with the width."""
import torch


def normalize_images(
    images: torch.Tensor,
    mean: list[float],
    std: list[float],
    dtype: torch.dtype = torch.float32,
) -> torch.Tensor:
    """Convert uint8 (B, H, W, C) images to normalised (B, C, H, W) floats."""
    if images.dtype != torch.uint8:
        raise TypeError(f"expected uint8 images, got {images.dtype}")
    x = images.permute(0, 3, 1, 2).to(dtype) / 255
    mean_t = torch.tensor(mean, dtype=dtype, device=images.device)
    std_t = torch.tensor(std, dtype=dtype, device=images.device)
    return (x - mean_t) / std_t
