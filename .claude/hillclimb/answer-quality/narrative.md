All numbers: 2 reps per question, **judge v3** (canonical decline sentence graded by rule), per-question scores averaged over reps, paired against the baseline. ✱ = 95% interval excludes zero. Earlier per-round tables in docs used judge v2; this table supersedes them.

| round | change (one line) | off-topic HELD-OUT right | off-topic seen right | answerable right | answerable wrongly declined | answerable faithful | flips | s/answer | $/run |
|---|---|---|---|---|---|---|---|---|---|
| 0 | baseline | 40% | 45% | **89%** | **0/110** | 86% | 4% | 5.6 | $0 |
| 1 | scope check + strict decline (prompt) | **100%** (+60 ✱) | 90% (+45 ✱) | 78% (−11 ✱) | 15/110 ❌ | 87% | 3% | 4.2 | $0 |
| 2 | scope by governing subject (prompt) | 80% (+40 ✱) | 85% (+40 ✱) | 83% (−6 ✱) | 5/110 ❌ | 89% | 5% | 5.2 | $0 |
| 3 | separate scope-check step + baseline prompt / template decline | 60% (+20 ✱) | 90% (+45 ✱) | **89%** (±0) | 2/110 (g10 only) | 86% | **0%** | 6.0 | $0 |

Best candidate: **round 3 (v3)**, the only variant that keeps in-scope quality at the baseline while improving off-topic handling. It breaks the strict zero-wrongful-declines guardrail on one question (g10, an alcohol rule asked about "beer"), so shipping is the user's call. Production still uses the baseline.

**Story so far.** The baseline answered in-scope questions well but handled only ~40% of off-topic questions correctly. Two prompt-only rounds showed a trade-off curve. v1's scope check plus strict decline handled every held-out off-topic question once graded correctly, but refused many real questions (answerable 78%). v2's subject-based scope rule halved that damage (83%) and lost some off-topic gains. v3 changed the architecture: a short separate scope check (who sets the rules → decided in code), then the unchanged baseline prompt or a fixed template decline. That kept in-scope quality exactly at the baseline (89%, no flips at all between reps) and improved off-topic handling significantly, though less on held-out (60%) than on the seen set it was developed on (90%). The held-out misses were activities co-governed by another body (a national park, city filming permits, privacy) and FAA material outside the index; v1's in-prompt check, which sees the passages, got those right. Along the way the judge was fixed twice (v2: scope statements are declines; v3: the app's exact decline sentence is graded by rule after the 8B judge mislabelled 5 of 18 identical template sentences), and every variant was re-scored under the same final rules. The held-out off-topic set has now been inspected and should be replaced with fresh questions before any further tuning round.

---

## Reality check: the fresh real-question set (after shipping v3)

24 real questions the public sent the FAA (faa.gov FAQ, labels from the regulation text), run on baseline and v3 with 2 reps each:

| fresh set | baseline | v3 |
|---|---|---|
| answerable right behavior (15) | 47% | 47% |
| off-topic right behavior (9) | 6% | 6% |

| retrieval, deployed config | Hit@1 | Hit@8 | MRR |
|---|---|---|---|
| golden (authored) | 51% | 97% | 0.70 |
| holdout (authored) | 75% | 85% | 0.78 |
| **fresh (real questions)** | **13%** | **53%** | **0.27** |

**What it means.** v3's scope check called all 24 fresh questions in scope. Every fresh off-topic question is FAA-governed but outside the index (authorization procedures, test administration, indoor flight, sighting reports, grants, public aircraft operations), the category v3 was known to miss, and the one real traffic is made of. The earlier off-topic sets (foreign countries, state law, products) reflected the author's imagination, not users. On answerable questions, 7 of 8 failures are retrieval misses: real people ask broad questions ("Who can fly a drone?", "Where can't you fly?"), and retrieval tuned on author-written, regulation-flavoured questions finds the right rule only half the time. **The binding constraint is retrieval on real questions, then an "is it actually in my documents?" check, not answer wording.** The fresh set has now been analyzed, so future changes need new questions to validate on (the FAA FAQ has unused drone questions for a second fresh set).

---

## Second real set through the full answer eval (after the retrieval round)

30 more real FAA FAQ questions (r01–r30, frozen in `e33c179` before the retrieval round; used there for retrieval only), baseline and v3, 2 reps each, judge v3:

| right behavior | first real set: baseline / v3 | second real set: baseline / v3 |
|---|---|---|
| answerable | 47% / 47% (15) | **86%** / 81% (21) |
| off-topic, as graded | 6% / 6% (9) | 11% / 11% (9) |
| off-topic, after the r25 grader fix | 6% / 6% | 22% / 22% |

| faithful (answerable) | baseline | v3 |
|---|---|---|
| authored questions (55) | 86% | 86% |
| first real set (15) | 66% | 65% |
| second real set (21) | 69% | 73% |

**What it means.**
- **When retrieval finds the rule, answerable behavior is fine.** 86% matches the authored 89%, and this set's retrieval Hit@8 was 90%. The first set's 47% came from broad beginner questions retrieval could not serve.
- **Faithfulness is the real-question gap: about 70% vs 86%.** The worst answers are on questions the index only partly covers. The model fills the gap with confident claims of its own: r03 said Part 107 certification "is permissible" for a 333 exemption (the FAA says no); r15 applied Part 48 to a >55 lb aircraft; r05 described website features the passage never mentions. `right_behavior` passes these because it only checks that a labelled section was cited; `faithful` catches them.
- **v3 adds nothing on real questions and cost one wrongful decline.** Its scope check called DroneZone, the FAA's own registration site, "a private company or association" and declined r10 in both reps. On real off-topic questions it caught only 1 of 18 across both sets: they are FAA topics that aren't indexed, which "who sets the rules?" can't detect by design. v3's value is limited to clear-cut out-of-jurisdiction questions, which real FAQ traffic rarely contains.
- **Grader error (audit, not re-scored):** a decline phrased "is not specified/explicitly stated in the indexed rules" (r25, all 4 runs, both variants) was labelled an unsupported claim. It's the same class as the judge-v3 template fix, but for free-form phrasing. Corrected, both variants handle 2/9 real off-topic questions; the comparison is unchanged.
- **Next, from evidence rather than imagination:** an "is the answer actually in these passages?" check (groundedness) would target both remaining real-world failures: unsupported claims on partly covered questions, and answering FAA topics that aren't indexed. Both real sets have now been analysed.
