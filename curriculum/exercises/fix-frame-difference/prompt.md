`frame_change` compares two video frames and is used to skip frames where nothing happened. It
reports large changes for scenes that only got slightly darker.

Fix it so that it meets this contract:

- `prev` and `curr` are `uint8` tensors of the same shape. Any shape is allowed.
- Return `(mean_change, changed_fraction)` as Python floats.
- `mean_change` is the mean absolute difference over all elements, on the 0 to 255 scale.
- `changed_fraction` is the fraction of elements whose absolute difference is strictly greater
  than `threshold`.
- Raise `ValueError` if the shapes differ or if either dtype is not `uint8`.

The frames contain at least one element.
