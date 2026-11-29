Separate scope-check step before answering; in-scope questions get the unchanged baseline prompt, out-of-scope ones a template decline

**Why an architecture change:** v1 and v2 showed that one prompt asked to both judge scope and answer moves along a trade-off curve. Declining more buys off-topic quality at the cost of in-scope quality: answerable right behavior was 89% → 78% (v1) / 83% (v2), both significant with 2 reps. v3 splits the jobs so each call does one thing.

**Pipeline:**
1. **Scope check:** one short structured call (Qwen3-8B, thinking off, greedy, max 300 tokens, ~1.7 s). It sees the question and the titles of the retrieved passages and returns `governed_by` (who sets the rules for exactly what is asked), then `in_scope`, `topic` and `where_to_look`. Field order makes it commit to the rule-maker before deciding (a cheap chain of thought). The final decision is **computed in code**: in scope only if the model said so *and* named the FAA. On the seen set, the model sometimes wrote "governed by a state or local government" and still said in_scope=true.
2. **In scope** → the **unchanged baseline prompt** answers (best in-scope quality).
3. **Out of scope** → a **fixed template**: "The indexed FAA rules do not cover <topic>. <where to look>". No generation, nothing to stretch or pad.

**Developed on the seen set only** (55 answerable + o01–o10), 2 iterations; held-out p01–p10 untouched:
- First version (just in/out with "if unsure, choose true"): answerable kept 55/55, off-topic caught 4/10. Too lenient on activities governed by someone other than the FAA.
- Added the `governed_by` field: 54/55, 7/10. The model's own reasoning contradicted its yes/no on 2 cases.
- Computing the decision from `governed_by` in code: **54/55 kept, 9/10 caught**. Still wrong: g10 (an alcohol question phrased as "beer", reasoned to be "general law") and o06 (insurance, reasoned to be the FAA). No seen-case nouns were added to the prompt to fix them.

**Expected:** answerable right behavior close to baseline (89%) minus ~1 case (g10); off-topic held-out well above baseline (40%). Latency: +~1.7 s per question for in-scope questions, faster for declines (no answer call).

**Also changed:** `regrade.ts` now strips only the judge turns from a trace, keeping v3's scope-check turns. Judge unchanged (v2).

---

**Grader fix found while analyzing v3: judge v3, applied to ALL variants.** The scope check sent 18 of 20 seen off-topic answers to the template decline, but the 8B judge labelled 5 of those 18 identical-format sentences ("The indexed FAA rules do not cover …") as unsupported *claims*, despite its rubric listing that exact pattern as `not_found`. Judge v3 adds deterministic rules for the app's documented decline format (also required verbatim by the v1/v2 prompts): that sentence is `not_found`, and an *uncited* second sentence right after it is the "where to look" pointer (`other`). A cited second sentence is still judged, so decline-then-pad is still caught (judge-check now 13/13, including that case). Because the rule sits on top of the stored judge verdicts, every variant is **re-scored from its saved transcripts** (`rescore.ts`) with no new judge calls. Dry-run impact: baseline 0 grade changes (it never uses the format), v1 16, v2 6, v3 7. All of them are canonical declines; answerable right behavior cannot change, because a refusal with no claims is still a refusal.
