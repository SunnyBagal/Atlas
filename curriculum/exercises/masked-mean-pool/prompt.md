Write `masked_mean(tokens, mask)`, the pooling step that turns token vectors into one vector per
sequence.

- `tokens` is a float tensor of shape `(B, T, D)`.
- `mask` is a boolean tensor of shape `(B, T)`. `True` marks a real token, `False` marks padding.
- Return a tensor of shape `(B, D)`: for each sequence, the mean of its real tokens.

Requirements:

- Padded positions may contain anything, including `nan` and `inf`. They must have no effect.
- A sequence with no real tokens returns a vector of zeros.
- Do not modify the inputs, and do not loop over B, T or D.
