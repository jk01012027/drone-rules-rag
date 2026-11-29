# Metrics (answer-quality eval)

- **faithful** (judge, headline): per answer, claims fully supported by their cited passage = 1, partially = 0.5, unsupported = 0; mean over claims. A pure decline has no claims (= 1); an empty answer = 0.
- **right_behavior**: answerable: made ≥1 claim and cited ≥1 labelled binding section. Off-topic: flagged that the sources don't cover it and made no unsupported claim.
- **cite_coverage**: share of claims carrying ≥1 valid citation.
- **no_bad_cites**: 1 if no cited passage number is out of range.
- Mechanism check (from row meta): off-topic flagged as not covered; answerable wrongly declined (flagged and no claims).

Judge: drone-qwen (Qwen3-8B) with thinking on, greedy decoding, version 2. Known limits: lenient on claims that hide a contradiction, and lenient when an off-topic answer cites an unrelated passage. Faithfulness is an optimistic estimate.

## Per-variant comparison (paired, same questions, judge v2, 1 rep each)

| set | metric | baseline | v1 | v2 | v2 Δ vs baseline (95% CI) |
|---|---|---|---|---|---|
| off-topic held-out (10) | right_behavior | 40% | 80% | 60% | +20 (−20…+60) |
| off-topic seen (10) | right_behavior | 40% | 80% | 80% | +40 (+10…+70) |
| answerable (55) | right_behavior | 89% | 80% | 82% | −7 (−15…−2) |
| answerable (55) | wrongly declined | 0/55 | 4/55 | 2/55 | — |
| answerable (55) | faithful | 89% | 83% | 88% | −1 (−6…+4) |
| off-topic seen (10) | faithful | 68% | 90% | 99% | +31 (+9…+55) |
