All numbers: 2 reps per question, judge v2, per-question scores averaged over reps, paired against the baseline. ✱ = 95% interval excludes zero.

| round | change (one line) | off-topic HELD-OUT right | off-topic seen right | answerable right | answerable wrongly declined | off-topic held-out faithful | s/answer | out toks | $/run |
|---|---|---|---|---|---|---|---|---|---|
| 0 | baseline | 40% | 45% | **89%** | **0/110** | 73% | 5.6 | 141 | $0 |
| 1 | scope check + strict 2-sentence decline | **75%** (+35 ✱) | 75% (+30) | 78% (−11 ✱) | 9/110 ❌ | 75% | 4.2 | 87 | $0 |
| 2 | scope judged by governing subject | 65% (+25) | **85%** (+40 ✱) | 83% (−6 ✱) | 2/110 ❌ | **90%** (+17 ✱) | 5.2 | 118 | $0 |

Run-to-run flips in right behavior (same variant, rep 0 vs rep 1): baseline 4%, v1 8%, v2 7%. Best candidate: **v2**. Best that passes the guardrails: **round 0 (baseline)**, which stays in production.

**Story so far.** The baseline answers in-scope questions well (89%, never declines a real question) but handles only ~40% of off-topic questions correctly, often stretching loosely related FAA rules or filling gaps from memory. v1's scope check doubled held-out off-topic handling (75%, a real effect with 2 reps) but made the model literal-minded: it declined 6 different answerable questions phrased in everyday words. v2 judged scope by who governs the subject. It cut wrongful declines to the same 2 questions in both reps (a test referred to by a name the sources never use, and an "alcohol" question phrased as "beer"), held most of the off-topic gain (65% held-out, 85% seen), and made off-topic answers more faithful (90%). Both prompts lower answerable right behavior in a way that is not noise (the baseline flipped zero answerable verdicts between its reps), and v2 costs about half as much as v1. So prompt wording alone moves the model along a trade-off curve: more declining buys off-topic quality with some answerable quality. Moving the curve itself likely needs a different lever: a separate scope-classification step before answering, vocabulary fixes on the retrieval side for named tests and everyday terms, or a stronger model than the 8B local one.
