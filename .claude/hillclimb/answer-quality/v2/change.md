Scope decided by who governs the subject, not by matching words (fixes v1's over-declining)

**Target:** keep v1's off-topic gain (held-out right behavior 80%) while restoring the guardrails v1 broke: answerable wrongly declined back to 0/55 (v1: 4/55) and answerable right behavior back to ~89% (v1: 80%).

**Behavior seen in v1 transcripts (answerable cases only; held-out off-topic answers remain unread):** v1's rule "sharing keywords with the question is not enough" made the model decline when the question's everyday wording differed from the regulation's wording, even though the governing rule was retrieved. Examples: g10, g23, g28 and g31 all declined with "The indexed FAA rules do not cover …", and g23 explicitly reasoned that "the rules address the operation of multiple small unmanned aircraft, but they do not specifically mention … a swarm".

**Change (one hypothesis: scope must be judged by subject/governing authority, not lexical overlap):** the scope paragraph now has an explicit *in scope* bullet. It covers how these FAA sources govern small drones, and says that if a passage governs the situation it answers the question even when none of the question's words appear. A separate *out of scope* bullet keeps v1's governance-based exclusions and the "shared words are not an answer" rule, but restricts it to out-of-scope subjects. v1's strict two-sentence decline and partial-answer rule are unchanged. No case-specific nouns were added.

**Canary (seen cases only):** g10, g23 and g31 answer again; g28 (a test referred to by a name the sources never use) still declines; o06 and o09 still decline cleanly; o04 still answers.

**Label concern raised (not changed without the user's OK):** o04 ("FCC license for a 5.8 GHz video transmitter") retrieves AC 107-2A ¶ B.6 "Spectrum Authorization", which discusses FCC spectrum rules. The judge finds the answer fully supported, so o04 may be mislabelled as off-topic.

**Judge:** unchanged (v2), so baseline and v1 rows remain directly comparable.
