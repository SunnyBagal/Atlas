import torch

from submission import normalize_images


def test_single_pixel() -> None:
    images = torch.tensor([[[[0, 255, 51]]]], dtype=torch.uint8)  # (1, 1, 1, 3)
    out = normalize_images(images, mean=[0.5, 0.5, 0.0], std=[0.5, 0.25, 0.1])
    got = [round(v, 4) for v in out.flatten().tolist()]
    assert got == [-1.0, 2.0, 2.0], f"expected [-1.0, 2.0, 2.0], got {got}"


def test_shape_and_dtype() -> None:
    images = torch.zeros(2, 4, 5, 3, dtype=torch.uint8)
    out = normalize_images(images, mean=[0.0] * 3, std=[1.0] * 3)
    assert tuple(out.shape) == (2, 3, 4, 5), f"expected (2, 3, 4, 5), got {tuple(out.shape)}"
    assert out.dtype == torch.float32, f"expected float32, got {out.dtype}"
