Write `split_by_group(cases, fractions, salt)`.

- `cases` is a list of dicts with a unique `"id"` and a `"group"`, both strings.
- `fractions` maps split names to their share, for example `{"dev": 0.6, "holdout": 0.4}`.
- `salt` is a string that identifies the dataset.

Return a dict from case id to split name.

- All cases of a group get the same split.
- The split of a group depends only on its name, the salt and the fractions. It must not change
  when other cases are added, removed or reordered, or when a new Python process runs the code.
- With many groups, each split receives close to its share of the **groups**. It need not be
  exact.
- A split with fraction 0 receives nothing.
- Raise `ValueError` if a fraction is negative or if the fractions do not add up to 1, with a
  tolerance of 1e-9.

Use the standard library only.
