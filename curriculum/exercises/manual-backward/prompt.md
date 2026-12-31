Compute the loss and gradients of a two-layer network without autograd.

```text
z = x @ W1 + b1          x  (N, D)    W1 (D, H)    b1 (H,)
h = relu(z)
p = h @ W2 + b2          W2 (H, K)    b2 (K,)
loss = mean((p - y)**2)  y  (N, K)    mean over all N * K elements
```

Write `loss_and_grads(x, y, W1, b1, W2, b2)`. Return `(loss, grads)`, where `loss` is a scalar
tensor and `grads` is a dict with the keys `"W1"`, `"b1"`, `"W2"` and `"b2"`.

- Do not use `backward`, `torch.autograd` or `torch.func`. The tests call your function under
  `torch.no_grad()`. Turning recording back on does not count: no tensor in your function may require
  gradients.
- Use the same convention as PyTorch: the derivative of ReLU at 0 is 0.
- Do not modify the inputs.
