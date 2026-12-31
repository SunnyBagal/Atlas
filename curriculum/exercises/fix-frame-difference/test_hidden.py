import torch

from submission import frame_change


def _frames(seed: int, shape: tuple[int, ...]) -> tuple[torch.Tensor, torch.Tensor]:
    g = torch.Generator().manual_seed(seed)
    make = lambda: torch.randint(0, 256, shape, dtype=torch.uint8, generator=g)
    return make(), make()


def test_full_range() -> None:
    black, white = torch.zeros(2, 2, dtype=torch.uint8), torch.full((2, 2), 255, dtype=torch.uint8)
    assert frame_change(black, white) == (255.0, 1.0), "black to white should be a change of 255 everywhere"
    assert frame_change(white, black) == (255.0, 1.0), "white to black should be a change of 255 everywhere"


def test_matches_a_plain_loop() -> None:
    for seed, shape in enumerate([(7,), (5, 6), (4, 5, 3)]):
        prev, curr = _frames(seed, shape)
        diffs = [abs(a - b) for a, b in zip(prev.flatten().tolist(), curr.flatten().tolist())]
        mean_change, changed = frame_change(prev, curr, threshold=60)
        assert abs(mean_change - sum(diffs) / len(diffs)) < 1e-3, f"wrong mean for shape {shape}"
        assert abs(changed - sum(d > 60 for d in diffs) / len(diffs)) < 1e-6, f"wrong fraction for shape {shape}"


def test_threshold_is_strict() -> None:
    prev = torch.tensor([100, 100, 100, 100], dtype=torch.uint8)
    curr = torch.tensor([125, 126, 75, 74], dtype=torch.uint8)
    _, changed = frame_change(prev, curr, threshold=25)
    assert changed == 0.5, f"changes are 25, 26, 25, 26 and only 26 exceeds 25, got {changed}"


def test_symmetric() -> None:
    prev, curr = _frames(11, (8, 8))
    assert frame_change(prev, curr) == frame_change(curr, prev), "swapping the frames changed the result"


def test_invalid_inputs_raise() -> None:
    u8 = torch.zeros(3, 3, dtype=torch.uint8)
    for prev, curr in ((u8, u8[:1]), (u8, u8[0]), (u8.float(), u8), (u8, u8.to(torch.int64))):
        try:
            frame_change(prev, curr)
        except ValueError:
            continue
        raise AssertionError(f"expected ValueError for {prev.shape} {prev.dtype} and {curr.shape} {curr.dtype}")


def test_returns_python_floats() -> None:
    result = frame_change(*_frames(3, (4, 4)))
    kinds = [type(value).__name__ for value in result]
    assert kinds == ["float", "float"], f"expected two Python floats, got {kinds}"
