`evaluate_regression` reports the mean squared error of a batch and the index of the example
with the largest absolute error. It runs without errors and its numbers are wrong: for perfect
predictions it reports a positive loss, and the "worst index" is sometimes larger than the batch.

Fix it so that it meets this contract:

- `pred` has shape `(N, 1)`, as returned by `nn.Linear(d, 1)`, or `(N,)`.
- `target` has shape `(N,)`.
- Return `(mse, worst)`. `mse` is a scalar tensor that can still be backpropagated through.
  `worst` is a Python `int` in `range(N)`.
- Raise `ValueError` for any other combination of shapes. Never broadcast one input against
  the other.

`N` is at least 1. If several examples share the largest error, any of their indices is fine.
