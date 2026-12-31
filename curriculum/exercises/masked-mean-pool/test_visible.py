import torch

from submission import masked_mean


def test_ignores_padding() -> None:
    tokens = torch.tensor([[[1.0, 10.0], [3.0, 30.0], [99.0, 99.0]]])
    mask = torch.tensor([[True, True, False]])
    out = masked_mean(tokens, mask)
    assert torch.allclose(out, torch.tensor([[2.0, 20.0]])), f"expected [[2, 20]], got {out.tolist()}"


def test_output_shape() -> None:
    out = masked_mean(torch.ones(2, 3, 5), torch.ones(2, 3, dtype=torch.bool))
    assert tuple(out.shape) == (2, 5), f"expected shape (2, 5), got {tuple(out.shape)}"
