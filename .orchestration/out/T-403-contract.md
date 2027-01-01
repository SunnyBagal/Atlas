# T-403: questions on contract v4, PRISM (from the screens)

Each point has a proposal. I build the fixtures to the proposals now and change them if you decide otherwise. **Bold = a screen cannot work without it.**

**A. Search results.** `POST /research/search` answers with a run, but nothing returns the candidates. Proposal: it answers `{search, run}`; `GET /research/searches/{id}` -> `Search {id, source, query, status:"running"|"ready"|"failed", reason|null, searched_at|null, total|null, candidates:[{id, title, authors[], year|null, arxiv_id|null, doi|null, abstract|null, published_on|null, updated_on|null, publication_status, watch[], excluded_by[], paper_id|null}]}`; `GET /research/searches` lists the last 20. `watch` and `excluded_by` are the topics whose words occur in title or abstract (pure code; excluded ones are shown folded, not removed). `paper_id` = already in the library. `from-search` -> `{added: Paper[], skipped:[{candidate_id, paper_id}]}`.

**B. Pages.** A page navigator needs the number of pages, also pages without text. Proposal: `versions[]` gains `pages|null`, `empty_pages:int[]`, `file:bool` and `extraction:{status:"running"|"ready"|"failed", reason|null, run_id}|null`, so a failed PDF is still explained after a reload. The PDF upload answers `{paper, run}`. `GET .../passages` gains `version_id` (default: the newest version with text).

**C. Offsets.** `start` and `end` are code points of the stored passage text, end exclusive, as in SIGNAL A. Applies to annotations and evidence.

**D. Evidence must say where it is.** "Inspect evidence" opens the passage. Proposal: each evidence item also returns `paper_id, paper_title, version_id, page|null, section|null`. Evidence may point to a passage of another paper (that is how contradicting sources appear). On write only `{passage_id, start, end, relation}` is sent.

**E. Writing claims and results.** `Claim` gains `review_id`. `POST|PATCH|DELETE /research/claims...` answer with the whole `Review`, because blockers and `version` change with it; PATCH and DELETE carry the review's `version`. Results are written as a list with `PATCH /research/papers/../reviews` (`PATCH /research/reviews/{id} {version, results[]}`); a result's `evidence` has the same form as in D, or is null. A number in `value` must be in the quote, otherwise it is a blocker.
List: `GET /research/reviews?paper_id=&status=`. Every route after creation is under `/research/reviews/{id}`.

**F. Suggestions.** As in FOUNDRY: `GET /research/papers/{id}/suggestions`, `POST /research/suggestions/{id}/items/{item_id} {decision}`, with `dropped` and `reason`. `suggest` needs `review_id` (a draft), because an accepted item goes into that review. `after` is `{field, value}` for `review` and `{text, kind, by, evidence[]}` for `claims`.

**G. Notes tab.** v4 has no notes, only annotations. Proposal: `GET|POST|PATCH|DELETE /research/notes` -> `Note {id, version, title, text, paper_ids[], updated_at}`, plain Markdown, always private (never in chat, shares or exports). And `GET /research/annotations?paper_id=&q=` -> `Annotation {id, version, passage_id, paper_id, paper_title, version_id, page|null, start, end, quote, note, colour:"yellow"|"green"|"blue"|"red", created_at}`. If notes are too much for this wave, the tab shows annotations only; tell me.

**H. Lab, missing writes.** `POST /research/experiments/{id}/deviations {text}`; `POST .../finish {finding}`; `POST .../abandon {reason}`; `PATCH /research/runs/{id} {outcome, note}`. `outcome` is null until the owner decides; `not_run` is for a planned run that did not take place. Run `status` = the run states of the core. `finish` needs at least one run with an outcome.
**I. Sandbox.** `sha256` = SHA-256 of the UTF-8 bytes of `code`, unchanged. The page computes it from the code it shows, so what was read is what is approved. The answer is `{experiment_run, run}`. `Run` also returns `code|null`, `stdout|null` (64 KB) and `problem|null` ("The program printed no JSON"), so the history shows what ran. Printed form: one JSON object `{"observations":[{"name","value","unit"}]}` on the last line. Without a sandbox: 503 as in FORGE. Experiment must be `locked`.

**J. Deleting and merging.** `DELETE` of a paper with a final review, an experiment or a share = 409 `in_use` with counts. After a merge the other id answers 404 and its versions carry `merged_from:{title}|null`, which is what `unmerge` accepts (409 `not_merged` otherwise).
**K. Editing identifiers.** A PATCH that changes `doi`, `arxiv_id` or `title` sets `identifiers` back to `unverified`.
**L. Triage** also returns `checked[]`. `based_on` is computed from `access`.
**M. Compare.** `paper` = `{id, title, year}`; `rows.field` = the review fields `question, method, data, baselines, metrics, assumptions, limitations, critique`; a cell is text or null (null = not written down). Drafts are allowed and marked: `columns[].status`.
