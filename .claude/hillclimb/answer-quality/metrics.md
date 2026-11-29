# Metrics (answer-quality eval)

- **faithful** (judge, headline): per answer, claims fully supported by their cited passage = 1, partially = 0.5, unsupported = 0; mean over claims. A pure decline has no claims (= 1); an empty answer = 0.
- **right_behavior**: answerable: made ≥1 claim and cited ≥1 labelled binding section. Off-topic: flagged that the sources don't cover it and made no unsupported claim.
- **cite_coverage**: share of claims carrying ≥1 valid citation.
- **no_bad_cites**: 1 if no cited passage number is out of range.
- Mechanism check (from row meta): off-topic flagged as not covered; answerable wrongly declined (flagged and no claims).

Judge: drone-qwen (Qwen3-8B) with thinking on, greedy decoding, version 2. Known limits: lenient on claims that hide a contradiction, and lenient when an off-topic answer cites an unrelated passage. Faithfulness is an optimistic estimate.

## Per-variant comparison (paired, same questions, judge v3, 2 reps averaged)

Judge v3 = judge v2 plus deterministic rules: "The indexed FAA rules do not cover …" is `not_found`, and an uncited sentence right after it is a pointer (`other`). Applied to all variants by re-scoring stored verdicts (rescore.ts).

| set | metric | baseline | v1 | v2 | v3 |
|---|---|---|---|---|---|
| off-topic held-out (10) | right_behavior | 40% | 100% (+60 ✱) | 80% (+40 ✱) | 60% (+20 ✱) |
| off-topic seen (10) | right_behavior | 45% | 90% (+45 ✱) | 85% (+40 ✱) | 90% (+45 ✱) |
| answerable (55) | right_behavior | 89% | 78% (−11 ✱) | 83% (−6 ✱) | 89% (±0) |
| answerable (110 answers) | wrongly declined | 0 | 15 | 5 | 2 (g10 ×2) |
| answerable (55) | faithful | 86% | 87% | 89% | 86% |
| — | run-to-run flips (right_behavior) | 4% | 3% | 5% | 0% |
| — | median answer time | 5.6 s | 4.2 s | 5.2 s | 6.0 s |

✱ = 95% interval excludes zero.
