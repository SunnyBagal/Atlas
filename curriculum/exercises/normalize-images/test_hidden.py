import torch

from submission import normalize_images

MEAN, STD = [0.1, 0.4, 0.7], [0.2, 0.5, 0.8]


def _images(shape: tuple[int, ...]) -> torch.Tensor:
    return torch.randint(0, 256, shape, dtype=torch.uint8, generator=torch.Generator().manual_seed(5))


def _check(images: torch.Tensor, out: torch.Tensor, why: str) -> None:
    for c in range(images.shape[3]):
        expected = (images[:, :, :, c].double() / 255 - MEAN[c]) / STD[c]
        assert torch.allclose(out[:, c].double(), expected, atol=1e-4), f"channel {c}: {why}"


def test_channels_stay_together() -> None:
    images = _images((2, 4, 5, 3))
    _check(images, normalize_images(images, MEAN, STD), "wrong values: were the axes moved or only relabelled?")


def test_width_equals_channels() -> None:
    images = _images((2, 4, 3, 3))
    out = normalize_images(images, MEAN, STD)
    _check(images, out, "wrong values when the width equals the number of channels")


def test_requested_dtype() -> None:
    images = _images((1, 2, 4, 3))
    out = normalize_images(images, MEAN, STD, dtype=torch.float64)
    assert out.dtype == torch.float64, f"asked for float64, got {out.dtype}"
    _check(images, out, "wrong values in float64")
    half = normalize_images(images, MEAN, STD, dtype=torch.bfloat16)
    assert half.dtype == torch.bfloat16, f"asked for bfloat16, got {half.dtype}"


def test_other_device() -> None:
    images = torch.zeros(2, 4, 5, 3, dtype=torch.uint8, device="meta")
    try:
        out = normalize_images(images, MEAN, STD)
    except (RuntimeError, NotImplementedError) as exc:
        raise AssertionError(f"failed for an input that is not on the CPU: {str(exc)[:120]}") from None
    assert out.device.type == "meta", f"the output should stay on the input's device, got {out.device}"


def test_rejects_float_images() -> None:
    try:
        normalize_images(torch.rand(1, 2, 2, 3), MEAN, STD)
    except TypeError:
        return
    raise AssertionError("float images should raise TypeError instead of being scaled twice")


def test_input_unchanged() -> None:
    images = _images((1, 3, 4, 3))
    copy = images.clone()
    normalize_images(images, MEAN, STD)
    assert torch.equal(images, copy), "the input batch was modified"
