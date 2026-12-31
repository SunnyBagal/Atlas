Write `agreement_report(human, judge)`, which measures a judge against human labels.

`human` and `judge` are lists of the same length. Human labels are `"pass"` or `"fail"`. Judge
verdicts are `"pass"`, `"fail"`, or `None` if the judge gave no usable verdict.

Return a dict with exactly these keys:

| Key | Value |
|---|---|
| `decided` | number of cases with a verdict |
| `undecided` | number of cases without a verdict |
| `agreement` | share of decided cases where both labels are equal |
| `kappa` | Cohen's kappa over the decided cases |
| `false_pass_rate` | judge says pass / all decided cases that the human failed |
| `false_fail_rate` | judge says fail / all decided cases that the human passed |

- Cases without a verdict count in `undecided` and nowhere else.
- A rate whose denominator is zero is `None`. Kappa is `None` if there are no decided cases or if
  the agreement expected by chance is 1.
- Raise `ValueError` if the lengths differ or if a label is not one of those listed above. A human
  label of `None` is invalid.
