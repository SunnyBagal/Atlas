# T-402: gaps in contract v4 RADAR, and what I build unless you object

I start with these now. Nothing here contradicts v4 except where marked **change**.

1. `POST /intel/feedback {import_id, decision_id, denominator|null, items[]}`. v4 has no decision here. `denominator` = how many people were asked. Totals show it only when every import of the decision has one.
   An input item is `{text, author|null, author_ref|null, source, url|null, posted_on|null, kind, private, counterexample}`. `author` is hashed and never stored.
   `parse` returns `{import_id, items[], skipped:[{line, reason}]}`, already masked, and saves nothing.
2. New reads: `GET /intel/feedback?decision_id=` -> `{items[], counts:{records, origins, denominator|null}, notes[], can_undo}`, `GET /intel/snapshots?decision_id=&alternative_id=`, `GET /intel/snapshots/{id}`, `GET /intel/decisions/{id}`.
3. Correcting wrong records: `PATCH /intel/feedback/{id} {kind, private, counterexample}`, `DELETE /intel/feedback/{id}`, `DELETE /intel/snapshots/{id}`, all in the history of the decision. Deleting an alternative that has snapshots = 409 `has_sources`. `nothing` and the last `manual` alternative cannot be deleted = 409 `required`.
4. A hypothesis is needed before the first evidence, feature or feedback item: 409 `hypothesis_missing`. Otherwise it would lock while empty.
5. Same URL, but two known different authors and different text: two origins. They are two comments on one page. A home page URL names no post and joins nothing.
6. `stale` of feedback = older than 365 days, and null when `posted_on` is unknown.
7. Matrix column gets `failed_check:{observed_on, failure}|null`, so that "could not check" differs from "nothing found". A cell gets `sources:[{snapshot_id, observed_on, state, text, quote}]`, because a contradiction has two. One column per alternative, plan, region and user type.
8. `comparable` needs the same plan name, region and user type, all known, and dates at most 30 days apart. Otherwise `why_not` says what differs.
9. `break_even_weeks.low` is also null when the verdict is `never`. `within_ceiling` is null when the ceiling lies inside the estimate. The last estimate is kept as `Decision.estimate|null`.
10. A `decided` decision is read-only except `revisit_when`; reopen it first (409 `decided`).
11. `undo` takes `{decision_id}` and takes back the newest merge or split of that decision. Merge and split of clusters: `POST /intel/clusters/{id}/merge {other_id, reason}`, `/split {item_ids[], task}`, and `POST /intel/clusters/undo {decision_id}`.
12. Suggestions as in FOUNDRY: `GET /intel/decisions/{id}/suggestions`, `GET /intel/suggestions/{id}`, `POST /intel/suggestions/{id}/items/{item_id} {decision}`.
13. `warnings[]` is a list of `{kind, text}`.
14. A memo that claims demand, market size or share is refused with 422 `unsupported_demand` and the field name.

**One question.** v4 says two snapshots of the same plan, region and user type that disagree give `contradicted`. With snapshots from different days this also marks a feature that was simply added later, for ever. I propose a **change**: on the same day it is `contradicted`; otherwise the newer day wins and the difference appears under Changes. Until you answer I build it as v4 says.
