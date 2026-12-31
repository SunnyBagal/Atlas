import torch

from submission import frame_change


def test_darker_and_brighter() -> None:
    prev = torch.tensor([[20, 20]], dtype=torch.uint8)
    curr = torch.tensor([[10, 30]], dtype=torch.uint8)
    mean_change, changed = frame_change(prev, curr)
    assert mean_change == 10.0, f"both pixels changed by 10, so the mean is 10, got {mean_change}"
    assert changed == 0.0, f"no pixel changed by more than 25, got a fraction of {changed}"


def test_identical_frames() -> None:
    frame = torch.full((4, 4, 3), 90, dtype=torch.uint8)
    assert frame_change(frame, frame.clone()) == (0.0, 0.0), "identical frames should give (0.0, 0.0)"
