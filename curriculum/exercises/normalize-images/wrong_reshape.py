"""Uses reshape, which relabels memory instead of moving the channel axis."""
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
    x = images.reshape(images.shape[0], images.shape[3], images.shape[1], images.shape[2]).to(dtype) / 255
    mean_t = torch.tensor(mean, dtype=dtype, device=images.device).view(-1, 1, 1)
    std_t = torch.tensor(std, dtype=dtype, device=images.device).view(-1, 1, 1)
    return (x - mean_t) / std_t
