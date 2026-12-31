"""Always returns float32."""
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
    x = images.permute(0, 3, 1, 2).float() / 255
    mean_t = torch.tensor(mean, dtype=torch.float32, device=images.device).view(-1, 1, 1)
    std_t = torch.tensor(std, dtype=torch.float32, device=images.device).view(-1, 1, 1)
    return (x - mean_t) / std_t
