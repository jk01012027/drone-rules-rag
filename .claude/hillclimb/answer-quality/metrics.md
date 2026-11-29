# Metrics (answer-quality eval)

- **faithful** (judge, headline): per answer, claims fully supported by their cited passage = 1, partially = 0.5, unsupported = 0; mean over claims. A pure decline has no claims (= 1); an empty answer = 0.
- **right_behavior**: answerable: made ≥1 claim and cited ≥1 labelled binding section. Off-topic: flagged that the sources don't cover it and made no unsupported claim.
- **cite_coverage**: share of claims carrying ≥1 valid citation.
- **no_bad_cites**: 1 if no cited passage number is out of range.
- Mechanism check (from row meta): off-topic flagged as not covered; answerable wrongly declined (flagged and no claims).

Judge: drone-qwen (Qwen3-8B) with thinking on, greedy decoding, version 2. Known limits: lenient on claims that hide a contradiction, and lenient when an off-topic answer cites an unrelated passage. Faithfulness is an optimistic estimate.

## Per-variant comparison (paired, same questions, judge v2, 2 reps averaged)

| set | metric | baseline | v1 | v2 | v1 Δ (95% CI) | v2 Δ (95% CI) |
|---|---|---|---|---|---|---|
| off-topic held-out (10) | right_behavior | 40% | 75% | 65% | +35 (+10…+60) | +25 (−5…+55) |
| off-topic seen (10) | right_behavior | 45% | 75% | 85% | +30 (0…+60) | +40 (+15…+65) |
| answerable (55) | right_behavior | 89% | 78% | 83% | −11 (−20…−3) | −6 (−13…−1) |
| answerable (110 answers) | wrongly declined | 0 | 9 | 2 | — | — |
| answerable (55) | faithful | 86% | 84% | 87% | −2 (−8…+5) | +1 (−5…+6) |
| off-topic held-out (10) | faithful | 73% | 75% | 90% | +2 (−29…+35) | +17 (+1…+36) |

Run-to-run noise (rep 0 vs rep 1, same variant): right_behavior flips on 4% / 8% / 7% of questions. Answerable faithfulness moved 89% → 83% between the baseline's two reps with no change, so per-variant faithfulness differences of ~6 points are noise.
