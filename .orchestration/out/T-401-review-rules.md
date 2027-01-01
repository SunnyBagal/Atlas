# T-401: review of the rules (orchestrator, my own examples)
Good: 76.5% against 76.52%, 1,200 cases, minus signs, units, unknown conditions, strict lab output.
**P1**
1. `assess`: a claim of the authors with only *contradicting* evidence has no blocker. It needs at least one supporting quote.
2. `assess`: a number in a claim counts as found when it stands only in a contradicting quote. Use supporting quotes only.
**P2**
3. `supported` accepts a number that is not a result: 2 in "as in Table 2", 2024 in "Smith et al. (2024)". Leave out numbers after Table, Figure, Fig., Section, Eq., Appendix, Ref., and years in brackets or citations.
4. It refuses true ones: "a BLEU score of 28.4" (unit before the number, same sentence, no other number between), "7B" with unit B, "1.5M tokens" with million, "1e-7", "3 × 10−4". If `core/numbers.py` is the cause, tell me: it is mine.
5. `comparison`: "Accuracy" and "accuracy", data set "A" and " A" or "a" count as different. Compare trimmed and without case; show the owner's own spelling.
6. `matching`: the topic "C++" matches "A C compiler". Keep + and # in words. "LLM" should find "LLMs".
**P3**
7. `similar`: "Lee, Ann" and "Ann Lee" are the same author.
Please add each example as a test.
