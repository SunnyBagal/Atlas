Write a percentile bootstrap interval for the matched delta that keeps related cases together.

`bootstrap_delta(pairs, resamples=2000, level=0.95, seed=0)`

`pairs` holds matched pairs only:

```json
{"group": "doc-7", "a_pass": true, "b_pass": false}
```

The delta of a set of pairs is `100 * (improved - regressed) / number of pairs`, in percentage
points. It is positive when B is better.

- Resample **groups** with replacement. Each resample draws as many groups as the data contains
  and uses all pairs of each drawn group, as often as the group was drawn.
- Compute the delta over all drawn pairs together, so that every pair has equal weight.
- Return `(low, high)`: the `(1 - level) / 2` and `(1 + level) / 2` quantiles of the resampled
  deltas. The tests allow for the different ways of picking a quantile.
- Return `None` if there are fewer than two groups.
- The same seed gives the same result. Do not touch the global `random` generator.

Use the standard library only.
