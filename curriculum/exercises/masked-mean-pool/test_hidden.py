import torch
from torch.overrides import TorchFunctionMode

from submission import masked_mean


def _reference(tokens: torch.Tensor, mask: torch.Tensor) -> torch.Tensor:
    rows = []
    for b in range(tokens.shape[0]):
        real = [tokens[b, t] for t in range(tokens.shape[1]) if bool(mask[b, t])]
        rows.append(torch.stack(real).mean(dim=0) if real else torch.zeros(tokens.shape[2]))
    return torch.stack(rows)


def test_equal_axis_sizes() -> None:
    tokens = torch.arange(27.0).reshape(3, 3, 3)
    mask = torch.tensor([[True, False, False], [True, True, False], [True, True, True]])
    out = masked_mean(tokens, mask)
    assert torch.allclose(out, _reference(tokens, mask)), "wrong when B == T == D: check which axes line up"


def test_matches_a_plain_loop() -> None:
    generator = torch.Generator().manual_seed(3)
    for b, t, d in ((2, 3, 5), (4, 6, 4), (1, 1, 1), (5, 2, 7)):
        tokens = torch.randn(b, t, d, generator=generator)
        mask = torch.rand(b, t, generator=generator) > 0.4
        out = masked_mean(tokens, mask)
        assert tuple(out.shape) == (b, d), f"expected shape {(b, d)}, got {tuple(out.shape)}"
        assert torch.allclose(out, _reference(tokens, mask), atol=1e-6), f"wrong values for shape {(b, t, d)}"


def test_all_padding_gives_zeros() -> None:
    tokens = torch.ones(2, 3, 4)
    mask = torch.tensor([[False, False, False], [True, False, False]])
    out = masked_mean(tokens, mask)
    assert torch.equal(out[0], torch.zeros(4)), "a sequence with no real tokens should give zeros"
    assert torch.equal(out[1], torch.ones(4)), "an empty sequence must not affect the others"


def test_non_finite_padding() -> None:
    tokens = torch.tensor([[[2.0], [float("nan")], [float("inf")]]])
    out = masked_mean(tokens, torch.tensor([[True, False, False]]))
    assert torch.equal(out, torch.tensor([[2.0]])), "nan or inf in the padding reached the result"


def test_inputs_are_not_modified() -> None:
    tokens = torch.full((1, 2, 2), 5.0)
    mask = torch.tensor([[True, False]])
    masked_mean(tokens, mask)
    assert torch.equal(tokens, torch.full((1, 2, 2), 5.0)), "tokens was modified in place"
    assert mask.tolist() == [[True, False]], "mask was modified in place"


def test_gradient() -> None:
    nan, inf = float("nan"), float("inf")
    tokens = torch.tensor([[[1.0], [1.0], [nan]], [[inf], [nan], [1.0]]], requires_grad=True)
    masked_mean(tokens, torch.tensor([[True, True, False], [False, False, False]])).sum().backward()
    expected = torch.tensor([[[0.5], [0.5], [0.0]], [[0.0], [0.0], [0.0]]])
    assert tokens.grad is not None and torch.allclose(tokens.grad, expected), "wrong gradient for tokens"


def test_exact_in_float64() -> None:
    tokens = torch.tensor([[[1.0], [2.0], [6.0]]], dtype=torch.float64)
    for mask, expected in (([True, False, False], 1.0), ([True, True, True], 3.0)):
        out = masked_mean(tokens, torch.tensor([mask]))
        assert out.dtype == torch.float64, f"the dtype of tokens should be kept, got {out.dtype}"
        assert abs(out.item() - expected) < 1e-12, f"expected exactly {expected}, got {out.item()!r}"


def test_no_loop_over_axes() -> None:
    class CountCalls(TorchFunctionMode):
        calls = 0

        def __torch_function__(self, func, types, args=(), kwargs=None):
            self.calls += 1
            return func(*args, **(kwargs or {}))

    counts = []
    for shape in ((2, 2, 2), (40, 2, 2), (2, 40, 2), (2, 2, 40)):
        tokens, mask = torch.ones(shape), torch.ones(shape[:2], dtype=torch.bool)
        with CountCalls() as counter:
            masked_mean(tokens, mask)
        counts.append(counter.calls)
    assert max(counts) == min(counts), f"the number of torch calls grows with the input size: {counts}"
