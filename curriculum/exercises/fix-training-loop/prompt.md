`fit` trains a classifier with SGD and validates after every epoch. It runs without errors.
Training is unstable, and validating the same model twice gives different losses.

Find and fix the problems so that it meets this contract:

- Each batch makes one plain SGD step (no momentum), using the gradient of that batch only. The
  model may arrive with gradients left over from earlier use. They must have no effect.
- Training batches run in training mode in **every** epoch.
- Validation runs in evaluation mode, records no autograd graph, and changes neither parameters
  nor buffers.
- Return one dict per epoch: `{"train_loss": float, "val_loss": float}`. Each is the mean over
  examples. `train_loss` uses the losses computed during training.

`train_batches` and `val_batches` are lists of `(x, y)` pairs. Batches can have different sizes.
The averages in the starter code are correct.
