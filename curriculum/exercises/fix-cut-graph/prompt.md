`balanced_loss` is meant to stop a model from ignoring small groups. It computes the mean squared
error within each group, averages those group losses with equal weight, and adds an L2 penalty on
the parameters:

```text
loss = mean over groups g of mse(pred[g], target[g])  +  weight * sum over p of sum(p**2)
```

The value it returns is correct. Training with it fails at `loss.backward()`.

Repair the function so that the whole loss is differentiable, with respect to `pred` **and** with
respect to the parameters in `params`.

- `pred`, `target` and `group` have shape `(N,)`. `group` holds integer group ids, which need
  not be consecutive.
- `params` is a list of tensors and may be empty.
- Return a scalar tensor. The value must not change.
