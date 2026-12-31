Write the two halves of a training script for a classifier, without `torch.optim`.

`train_epoch(model, batches, lr)`

- Goes through `batches` once, in training mode, with one plain SGD step per batch:
  `p = p - lr * gradient`, applied in place to the model's parameters.
- Each step uses the gradient of its own batch only.
- A parameter that received no gradient stays unchanged.
- Returns the mean training loss over **examples**, as a float, using the losses computed along
  the way.

`evaluate(model, batches)`

- Returns `(loss, accuracy)` as floats, both averaged over examples. The predicted class is the
  index of the largest logit.
- Runs in evaluation mode and records no graph.
- Leaves the model in the mode it was in before the call.

`batches` is a non-empty list of `(x, y)` pairs, and `model(x)` returns logits of shape `(N, C)`.
`y` holds class indices of shape `(N,)`. Use `F.cross_entropy` for the loss. Batches can have
different sizes.
