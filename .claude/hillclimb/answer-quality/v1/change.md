Scope check + strict two-sentence decline in the system prompt (off-topic handling)

**Target:** `right_behavior` on off-topic questions (baseline: 2/10 by the judge, 3/10 after human review). Headline = the 10 held-out off-topic questions in `eval/offtopic-holdout.json`, written before this change and never used to tune it. **Guardrails:** answerable right behavior (89%), faithfulness, and no answerable question wrongly declined (0/54).

**Behaviors seen in the baseline transcripts (o01–o10, the "seen" off-topic set):**
- *Stretching:* applying an FAA passage written for a different situation because it shares keywords with the question (an airport rule offered for a city-park question; a rule for drone operators offered for a question about people shooting at drones).
- *Filling from memory:* stating rules of other bodies or numbers that appear in no passage.
- *Decline-then-pad:* "the sources don't cover this. However, under Part 107…" followed by unrelated rules.

**Change (one hypothesis: the model has no explicit step to decide whether the results actually answer the question):** add a scope-check paragraph before the answering rules. It defines what the index covers positively, states that keyword overlap is not an answer, requires an exact two-sentence decline ("The indexed FAA rules do not cover <topic>." + where to look) with nothing added, and adds a partial-answer rule so answerable questions with incomplete results are not over-declined. Topics from the seen cases are deliberately not named.

**Expected regressions to watch:** answerable questions whose binding rule was not retrieved (g27, h01, h03, h05) may now be declined instead of answered from the Advisory Circular.

**Grader change made alongside (applies to BOTH variants):** judge v2 labels statements about what the sources cover ("The indexed FAA rules do not cover X", "outside the scope of the indexed rules") as `not_found`. The canary showed judge v1 scored v1's own decline sentence as a false claim; the baseline is re-graded with judge v2 (`regrade.ts`) so both variants are compared under the same grader. Judge v2 passes all 12 checks in `judge-check.ts`. Also added: a one-time sampled retry when a greedy judge call loops (baseline h08), which only affects calls that would otherwise fail.
