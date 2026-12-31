Image files decode to `uint8` with channels last. Models expect floats with channels first,
normalised per channel. Write the conversion:

`normalize_images(images, mean, std, dtype=torch.float32)`

- `images` is a `uint8` tensor of shape `(B, H, W, C)`.
- `mean` and `std` are lists of `C` Python floats, on the 0 to 1 scale. `std` has no zeros.
- Return a tensor of shape `(B, C, H, W)` with the requested `dtype`, on the same device as
  `images`. Each value is `(pixel / 255 - mean[c]) / std[c]`.
- Raise `TypeError` if `images` is not `uint8`.
- Do not modify `images`.

One test runs your function on the `meta` device, which has shapes but no values. Code that reads
values back, such as `.item()` or `if images.max() > 1`, cannot run there.
