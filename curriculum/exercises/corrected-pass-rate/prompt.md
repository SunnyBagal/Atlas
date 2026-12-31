Write `corrected_pass_rate(calibration, verdicts, min_gap=0.1)`.

- `calibration` is a list of `(human, judge)` pairs of booleans, where `True` means pass. These
  are cases that both a person and the judge have labelled.
- `verdicts` is a list of booleans: the judge's verdicts on new cases without human labels.

Estimate from the calibration pairs:

- `s`: the share of human-passed cases that the judge passes
- `f`: the share of human-failed cases that the judge passes

Return the estimated true pass rate of the new cases as a float, limited to the range 0 to 1.

Return `None` if the estimate is not possible or not trustworthy:

- `verdicts` is empty
- the calibration pairs contain no human pass, or no human fail
- `s - f` is smaller than `min_gap` (a gap of exactly `min_gap` is accepted)
