Write `find_leaks(cases)`, which audits a split that already exists.

Each case is a dict:

```json
{"id": "c1", "group": "doc-7", "input": "What is the total?", "split": "dev"}
```

`group` can be `null` (`None`), which means that the source is unknown.

Two cases are **linked** if they have the same known group, or if their inputs are equal after
converting to lower case and collapsing every run of whitespace into one space, with none at the
start or end. Links are transitive: cases connected through other cases belong to the same
cluster.

Return the clusters that contain more than one split, as a list of lists of case ids. Sort the
ids within each cluster, and sort the clusters. Return an empty list if nothing leaks.

Use the standard library only. Ids are unique strings.
