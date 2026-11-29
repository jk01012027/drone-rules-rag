# RAG in 2026: a practical guide, learned by building this project

This guide explains the techniques in this repository, what the evaluation measured, and how to pick techniques for *your* project. Every claim about this project is backed by a number you can reproduce with `npm run eval`.

---

## 1. RAG in one picture

```
            INGEST (offline, once per change)                      QUERY (online, per question)
 sources → parse → chunk → (contextualise) → embed → index    question → rewrite/expand → retrieve (keyword + vector)
                                                              → fuse → rerank → select → LLM with citations → answer
```

RAG = **R**etrieve the few passages that matter, then **G**enerate an answer *constrained to* those passages. You use it when the model doesn't know your data, the data changes, or answers must be traceable.

**Rule of thumb:** answer quality is capped by retrieval quality. If the right passage isn't in the top-k, no prompt can save the answer. That's why most of this project, and most of this guide, is about retrieval and measuring it.

---

## 2. What this project measured

Corpus: 359 chunks from 14 CFR Parts 107/89/48, 49 U.S.C. § 44809 and FAA AC 107-2A. Two labelled question sets:

- **golden** (35 questions): used *during development*. The thesaurus was tuned by looking at its misses.
- **holdout** (20 questions): written separately, never used for tuning. **This is the honest number.**

A "hit" means a correct *binding* passage (regulation or statute) was retrieved.

| Config | Golden Hit@1 | Golden Hit@8 | Golden MRR | Holdout Hit@1 | Holdout Hit@8 | Holdout MRR | ms/query (CPU) |
|---|---|---|---|---|---|---|---|
| 1. BM25 only | 17% | 63% | 0.330 | 55% | 80% | 0.620 | 2 |
| 2. Dense only (gte-small) | 37% | 83% | 0.512 | **80%** | 85% | **0.825** | 21 |
| 3. Hybrid, plain RRF | 34% | 69% | 0.461 | 55% | 85% | 0.671 | 10 |
| 4. + thesaurus expansion | 46% | 97% | 0.667 | 60% | 85% | 0.717 | 12 |
| 5. + weighted RRF (keyword ×0.5) | **51%** | **97%** | **0.705** | 75% | 85% | 0.785 | 11 |
| 6. + authority quota (**deployed**) | 51% | 97% | 0.705 | 75% | 85% | 0.785 | 11 |
| 7. + cross-encoder rerank (MiniLM) | 34% | 91% | 0.537 | 60% | 85% | 0.696 | 1130 |

### Lessons (the important part)

1. **Vocabulary mismatch was the #1 problem.** The regulations never say "drone"; they say "small unmanned aircraft". Users say "license", "spotter" and "for fun"; the law says "remote pilot certificate", "visual observer" and "limited recreational operations". A 26-line thesaurus took golden Hit@8 from 69% to 97%.
2. **…but part of that gain was overfitting.** On the holdout, expansion barely moved Hit@8. Holdout questions happened to use regulatory vocabulary, so dense search already handled them. *Always keep a holdout set.* Without it we would have claimed a 28-point gain.
3. **"Hybrid" is not automatically better.** Plain RRF *hurt* Hit@1 on the holdout (80% → 55%) because noisy keyword matches out-voted a good vector ranking. Down-weighting the keyword list (weighted RRF) recovered most of it. Tune fusion weights on your data.
4. **A generic reranker made things worse.** `ms-marco-MiniLM` was trained on web search, not legal text, and it is 100× slower on CPU. "Add a reranker" is the most common advice in 2026 and usually right. Here it wasn't. Use a strong, domain-appropriate reranker (Cohere/Voyage rerank APIs, `bge-reranker-v2`, or an LLM reranker) and *measure*.
5. **Corpus imbalance needs metadata, not just relevance.** The advisory circular is 64% of chunks and paraphrases the rules in friendlier words, so it often outranks the binding text. The **authority quota** (always include the best 3 regulation/statute chunks) doesn't change Hit@8 here, but it guarantees the LLM sees the law, not just commentary. In production it also exposed a bug: SQL truncated candidates to 30 before the quota ran. I found it by diffing production results against local results for the same query.
6. **Prove index-time and query-time embeddings match.** The chunks were embedded on a laptop (transformers.js) and queries in the cloud (Supabase edge runtime). Running the same query through both produced identical vector rankings. If they diverged (different model, pooling or normalisation), retrieval would silently degrade.
7. **The embedder's token limit is a silent bug factory.** gte-small truncates after 512 tokens, so the end of a long chunk is simply never searchable. Chunks here are packed against the real tokenizer to ≤460 tokens.
8. **Postgres FTS is not BM25.** `ts_rank_cd` ranks differently from the local BM25, so production keyword ranks differ slightly from the offline eval. If exact BM25 matters, use ParadeDB `pg_search` or VectorChord-bm25, or an engine like Elasticsearch/OpenSearch/Vespa.

---

## 3. Technique catalogue: what, when, why

### 3.1 Ingestion (biggest lever, most often neglected)

| Technique | What it is | Use when | Used here? |
|---|---|---|---|
| **Structure-aware chunking** | Split on the document's own units (sections, headings, numbered paragraphs) instead of every N characters | Any document with structure: laws, manuals, docs, contracts | ✅ eCFR sections, AC ¶ numbers |
| **Token-budgeted packing** | Pack whole paragraphs until the embedder's limit | Always; measure with the real tokenizer | ✅ ≤460 tokens |
| **Contextual chunk headers** | Prefix each chunk with its hierarchy (Doc > Chapter > Section) | Cheap win for any hierarchical corpus | ✅ |
| **Contextual Retrieval (LLM)** | An LLM writes 1–2 sentences situating each chunk within the whole document; index that too. In Anthropic's 2024 report, retrieval failures fell by ~35% (embeddings), ~49% (with BM25), ~67% (with reranking) | Loosely structured prose where chunks lose meaning; budget for one LLM call per chunk (prompt caching makes it cheap) | ⚙️ `scripts/contextualize.ts` (optional, needs API key) |
| **Late chunking** | Embed the *whole* document with a long-context embedder, then pool token embeddings per chunk so each vector carries document context | Long documents and an embedder with a long window; an alternative to LLM contextualisation without LLM cost | ❌ (gte-small has a 512-token window) |
| **Parent–child / small-to-big** | Retrieve small precise chunks, send their larger parent section to the LLM | Answers need surrounding context (procedures, contracts) | Partly (sections are already the parent) |
| **Semantic chunking** | Split where embedding similarity between sentences drops | Unstructured text with no headings. Often not better than structure or fixed-size; measure | ❌ |
| **Visual document retrieval** (ColPali-style) | Embed page *images* directly, so tables, charts and layout survive | Scanned PDFs, slides, financial reports, forms | ❌ (text-native sources) |
| **Metadata extraction** | Store source, date, authority, product, permissions per chunk | Always. Enables filters, quotas, freshness, access control | ✅ `authority`, `ref`, `url` |

### 3.2 Retrieval

| Technique | What / why | Use when | Used here? |
|---|---|---|---|
| **BM25 / keyword** | Exact-term matching; free, fast, explainable; nails IDs, codes, numbers | Always as one leg of hybrid, especially for legal, code, product SKUs and error codes | ✅ (Postgres FTS) |
| **Dense vectors** | Semantic similarity; handles paraphrase | Always as the other leg | ✅ gte-small + pgvector HNSW |
| **Hybrid + RRF** | Fuse rankings by `Σ w/(k+rank)`, so score scales never need normalising | The production default in 2026 | ✅ weighted (keyword 0.5) |
| **Learned sparse (SPLADE etc.)** | Keyword-style index with learned term expansion | When BM25 vocabulary mismatch hurts and you can host the model | ❌ |
| **Late interaction (ColBERT)** | Token-level matching; more precise than single-vector | High-precision search where you can afford bigger indexes | ❌ |
| **Query expansion (thesaurus)** | Append domain synonyms | Known jargon gap; zero latency, zero cost | ✅ |
| **LLM query rewriting / HyDE / multi-query** | Have an LLM rewrite the question, write a hypothetical answer to embed (HyDE), or generate several variants | Vague or conversational queries; follow-up questions in chat (always rewrite with history) | ❌ (single-turn demo) |
| **Reranking** | A cross-encoder or LLM scores (query, passage) jointly on the top 20–50 | Usually the single biggest precision gain *if the reranker fits your domain* | Measured; generic MiniLM rejected |
| **Metadata filters / quotas** | Restrict or guarantee by attributes (authority, date, tenant, ACL) | Multi-source corpora, permissions, freshness | ✅ authority quota |

### 3.3 Generation

| Technique | Why | Used here? |
|---|---|---|
| **Native citations** (Claude `search_result` blocks) | The model returns machine-readable citations pointing at the exact passage, with no fragile "[3]" parsing and no invented references | ✅ |
| **Grounding + abstention rules** | "Answer only from results; if missing, say so." This is the main defence against hallucination | ✅ system prompt |
| **Authority instructions** | Tell the model which sources win on conflict (binding regulation > 2021 guidance) | ✅ |
| **Streaming** | Show sources in under 1 s and tokens as they arrive; perceived latency drops a lot | ✅ SSE |
| **Prompt caching** | Cache stable prefixes (system prompt, large shared docs) for about 90% cheaper input | Used in `contextualize.ts`; the per-query prompt is too short to cache |
| **Refusal fallbacks** | Server-side fallback model if a safety classifier declines | ✅ `fallbacks: "default"` |

**Native vs. prompted citations.** This repo has two generation paths over the *same* retrieval:

| | Claude (`search_result` blocks) | Open model via OpenAI-compatible API (`--local`) |
|---|---|---|
| How citations work | API returns structured citations pointing at the exact passage and paragraph | Prompt asks for "[n]"; the app parses it afterwards |
| What can go wrong | Very little: citations always point at real passages you sent | Invented numbers, missing citations, or a *valid* number on the wrong claim (undetectable without an extra check) |
| Our defence | none needed | `validateCitations()` flags out-of-range numbers and uncited answers |
| Cost / privacy | per-token API cost; data leaves your machine | $0 and fully offline with Ollama; quality and speed depend on model size and hardware |

**Measured locally** (Qwen3-8B Q4_K_M via Ollama on an AMD RX 7600 8 GB, 100% GPU, thinking off): about 44 tokens/s, 2–3 s to first token with a 3k-token prompt, 6–8 s per full answer, $0. It answered the night-flight and Remote ID questions correctly and declined an out-of-scope question (Canadian rules) instead of inventing an answer. But it attached one claim ("avoid restricted airspace") to a passage about visual line of sight: a valid-but-wrong citation that `validateCitations()` cannot detect. That's exactly the gap native citations close. A second failure mode showed up on the website: asked about flying over a wedding, it cited the right Advisory Circular table [3] but compressed "prohibited over open-air assemblies **unless the drone meets Remote ID rules (§ 89.110/89.115); the prohibition is waivable**; Category 3 never" into "prohibited unless a waiver is obtained". The citation was correct but the summary was lossy. Small models tend to drop exceptions-to-exceptions, which is exactly what legal text is full of.

How the website's local mode works: the browser calls the Edge Function with `generate: false`, which returns the sources plus the exact OpenAI-format prompt (built by the same shared code as the CLI). The browser then streams the answer from `http://localhost:11434/v1`. Browsers allow an HTTPS page to call `http://localhost`, but Ollama rejects web origins it doesn't know (CORS). `OLLAMA_ORIGINS=https://<your-site>` allows exactly one site, and every other website still gets `403`. That trade-off is worth understanding: any origin you add can use your local model.

Turning thinking off matters on small hardware: with Qwen3's default thinking, a one-line answer produced 204 tokens (528 characters of hidden reasoning) instead of 12. For extraction-style RAG answers, reasoning rarely pays for its latency at this model size.

Rule of thumb: for anything user-facing where trust matters, native citations (or a separate verification step: a second model checking each sentence against its cited passage) are worth paying for. For learning, prototyping and private data that must not leave the machine, a local model is fine. Keep the retrieval layer model-agnostic, as this repo does, so you can swap generators.

### 3.4 Architectures beyond the basic pipeline

| Pattern | What | Use when | Avoid when |
|---|---|---|---|
| **Long context, no retrieval** | Put the whole corpus in the prompt (1M-token models plus caching) | Small, stable corpora (roughly ≤100–200k tokens), low query volume, questions that need the whole picture | Large or fast-growing corpora; high QPS. This corpus is ~85k tokens, about 20× the input of a 4k-token RAG prompt per question. Prompt caching cuts the price of those repeated tokens by ~90%, so at low volume long context is a legitimate option here; RAG wins on cost at volume, latency, and precise citations |
| **Agentic RAG** | The LLM calls a `search` tool repeatedly, reformulates, reads, then answers | Multi-step or multi-hop questions ("compare X across Y"); codebases (grep and read beats embeddings) | Simple factual Q&A, where it adds latency and cost for nothing |
| **Corrective / self-reflective RAG** | Grade retrieved passages; re-search or abstain if they're weak | High-stakes answers where a confident wrong answer is costly | Latency-critical paths |
| **GraphRAG** | Build an entity/relationship graph plus community summaries | "Global" questions over a big corpus ("main themes across 5,000 reports"), relationship-heavy domains | Point lookups; it takes weeks to build and is costly to keep fresh |
| **Router** | Classify the query, then send it to the right index, tool or strategy | Mixed workloads (FAQ vs. analytics vs. chit-chat) | Single-purpose bots |

---

## 4. Which technique for which project

| Project type | Recommended stack | Why |
|---|---|---|
| **Small FAQ / policy bot (<200 pages, rarely changes)** | Long context + prompt caching. No vector DB | Simplest system that works; caching makes it cheap; nothing to keep in sync |
| **Product docs / customer support** | Structure-aware chunks, hybrid + strong reranker, citations, multi-turn query rewriting | Docs are structured and full of exact terms (API names, error codes); users ask follow-ups |
| **Legal / regulatory / compliance** (this project) | Structure-aware parsing, hybrid with keyword emphasis on exact citations, authority metadata and quotas, mandatory citations, abstention, held-out eval | Wrong answers are costly; users must verify; section numbers and exact phrases matter |
| **Enterprise knowledge across many tools** | Connectors, metadata + **ACL filtering at retrieval time**, hybrid + rerank, freshness re-indexing | The hard parts are permissions and staleness, not the LLM |
| **Codebase Q&A / coding agents** | Agentic search (grep, symbol and AST tools, file reads) over embeddings | Code is exact and structural; an agent that searches iteratively beats vector similarity |
| **Research synthesis across thousands of docs** | Map-reduce summarisation or GraphRAG; agentic RAG for multi-hop | Questions need the whole corpus, not 8 chunks |
| **Scanned PDFs, slides, financial filings** | Layout-aware parsing (tables), or visual page embeddings (ColPali-style) | Plain text extraction destroys tables and figures |
| **Fast-changing data (prices, tickets, inventory)** | Live tools or APIs called by the LLM, not a static index; incremental indexing for the rest | An index is stale the moment it's built |
| **High-volume, cost-sensitive** | Small open embedder + BM25, semantic answer cache, small or fast LLM at low effort | Per-query cost dominates; most questions repeat |
| **Multilingual** | Multilingual embedder (e.g. bge-m3, Cohere/Voyage multilingual) + per-language BM25 analyzers | English-only models like gte-small fail silently |

---

## 5. Production checklist (what "deployed in the real world" means)

- [x] **Evaluation before tuning**: labelled questions, Hit@k/MRR, a held-out set (`eval/`)
- [x] **Observability**: every question, retrieved IDs, latency, tokens and status logged (`ask_log`); this becomes your next eval set
- [x] **Cost controls**: per-IP and global rate limits, `max_tokens` cap, question-length cap
- [x] **Security**: RLS on, no public table access, functions revoked from the public role, token-protected ingest, no secrets in the frontend, hashed IPs
- [x] **Graceful degradation**: retrieval-only mode when the LLM key is missing; typed error events
- [x] **Reproducible ingestion**: pinned eCFR date, raw files kept, idempotent upsert
- [ ] **Answer-quality eval**: LLM-as-judge for faithfulness (is every sentence supported by a citation?) and correctness on a sample
- [ ] **Freshness**: scheduled job that checks eCFR `latest_amended_on` and re-ingests changed parts
- [ ] **Prompt-injection hygiene**: documents are untrusted input. Here they are government sources, but user-uploaded corpora need sanitising and an instruction that retrieved text is data, not commands
- [ ] **CORS lock-down**: set `ALLOWED_ORIGINS` to the real frontend origin

## 6. Answer-quality eval (measuring the generated answers, not just retrieval)

Section 2 measured whether the right passage was *retrieved*. This eval measures whether the *answer* is right: [eval/answers/](../eval/answers/). Each of 65 questions (35 golden + 20 holdout answerable, plus 10 off-topic questions the bot should decline) runs through the real local pipeline. Retrieval uses the deployed config, the prompt is the shared one, and generation is Qwen3-8B via Ollama. An LLM judge then labels every answer sentence `claim` / `not_found` / `other` and checks each claim against the passage it cites.

| Metric | What it means | How it's graded |
|---|---|---|
| **Faithfulness** (headline) | Share of claims supported by their cited passage (full = 1, partial = 0.5, none = 0) | Judge, per sentence |
| **Right behavior** | Answerable: answered and cited a labelled binding section. Off-topic: said "not in my sources" and invented nothing | Computed from judge labels + labels in the question files |
| **Cite coverage** | Share of claims that carry a citation | Deterministic |
| **No bad cites** | Never cites a passage number that doesn't exist | Deterministic |

### Building a judge you can trust (what went wrong first)
The judge (Qwen3-8B, thinking on) had to pass [judge-check.ts](../eval/answers/judge-check.ts) before grading anything. That's 9 answers with known verdicts: a correct answer, a changed number, a wrong passage cited, empty, "I don't know", an answer to the wrong question, a correct and an invented off-topic answer, plus the same answer graded twice.
1. Version 1 asked "did the answer decline?" as one holistic question, and the 8B judge got it wrong. Asking per-sentence labels and *computing* "declined" fixed it.
2. Vague label definitions made it call "In Canada you need a certificate" `not_found`. Concrete examples in the definitions fixed it.
3. Temperature 0.6 + fixed seed was **not** repeatable on the GPU (0.75 one run, 1.0 the next). Greedy decoding fixed it. Side effect: one judge call later got stuck in a reasoning loop (h08, hit 8,000 tokens). The harness correctly logged it as a grader error, not a zero.
4. The pilot audit found it passes ~2 in 25 claims that hide a contradiction ("night starts at sunset"). A "quote the evidence first" variant didn't fix that and was 35% slower, so it was reverted. **A small judge sets a ceiling on how precise your eval can be.**

### Baseline results (Qwen3-8B local, 1 run, 64 of 65 scored)

| Set | n | Faithfulness | Right behavior | Cite coverage | No bad cites |
|---|---|---|---|---|---|
| Answerable | 54 | 88% (83–93) | **89%** (81–96) | 75% (67–82) | 100% |
| — golden | 35 | 89% | 91% | 77% | 100% |
| — holdout | 19 | 88% | 84% | 72% | 100% |
| Off-topic | 10 | 60%* | **20%** (judge) / 30% (human audit) | 51% | 100% |

95% bootstrap intervals in brackets. Median answer time 5.7 s (p90 7.4 s), $0. *Overstated; see the audit below.

**What it says:**
- **Answerable questions are in good shape.** No answerable question was wrongly declined, and no invented citation numbers appeared. Of the 6 misses, **4 are retrieval misses**: the binding rule never reached the model. The worst consequence: without § 89.105 it gave the wrong Remote ID compliance date. Retrieval improvements are the next lever for this half.
- **Off-topic handling is the biggest weakness.** Only 3 of 10 off-topic questions were declined. The rest stretched FAA rules to fit ("shooting down a drone violates § 107.23") or invented facts ("Part 107 requires $500,000 liability insurance"). This is a prompt/generation problem. The fix gets measured as `v1` on this same eval.
- **The judge is noisy at the edges.** A human audit of all 16 failing or off-topic cases found 1 wrong behavior verdict (a correct "outside the scope" decline labelled a claim), several scope statements labelled as claims, and lenient support verdicts when an off-topic answer cites an unrelated passage. Trust the behavior numbers more than off-topic faithfulness, and re-grade with a stronger judge (Claude) to calibrate.
- **Noise floor:** with 64 cases × 1 run, a change in right behavior smaller than ~±12 points isn't distinguishable from noise, and the same question can score differently on rerun (g04: 1.0 in the pilot, 0.7 here). Use 2+ runs before acting on small differences.

### Round 1 (v1): a scope-check prompt, and the trade-off it exposed

v1 added an explicit "first, check scope" step and a strict two-sentence decline to the system prompt ([change.md](../.claude/hillclimb/answer-quality/v1/change.md)). Three rules kept the comparison honest:
1. 10 **fresh off-topic questions** ([offtopic-holdout.json](../eval/offtopic-holdout.json)) were written *before* the change and never read while tuning. Their score is the headline.
2. The canary showed the judge scored v1's own decline sentence as a false claim. So the judge was fixed first (v2: statements about what the sources cover count as declines; 12/12 checks), and the baseline's saved answers were **re-graded with the same judge** ([regrade.ts](../eval/answers/regrade.ts)) before comparing.
3. Guardrails were agreed up front: answerable right behavior must hold, and no answerable question may be wrongly declined.

| | baseline | v1 | paired Δ |
|---|---|---|---|
| Off-topic **held-out** right behavior | 40% | **80%** | +40 (CI −10…+80, n=10) |
| Off-topic seen right behavior | 40% | 80% | +40 (CI +10…+70) |
| Answerable right behavior | 89% | 80% | −9 |
| Answerable wrongly declined | 0/55 | **4/55** | guardrail broken |
| Median answer time | 5.6 s | 4.2 s | shorter answers |

**Verdict: not shipped.** The off-topic gain was real (checked by hand: clean declines, not judge-gaming) and it generalized to unseen questions. But "sharing keywords is not enough" made the model **literal-minded**: it refused real questions whose everyday wording differed from the regulation's ("beer" vs "alcoholic beverage", "swarm" vs "multiple small unmanned aircraft", "TRUST test" vs "aeronautical knowledge and safety test"), even with the right rule retrieved. This is the classic precision/recall trade-off of refusal tuning: push a model to decline more and it starts declining things it shouldn't. Without the answerable guardrail, v1 would have looked like a pure win.

Two more lessons from the round:
- **Changing the judge's prompt moves unrelated scores.** Judge v2 targeted scope sentences, yet shifted faithfulness on 17 of 75 baseline answers by up to ±0.25 (the average didn't move). Never compare variants graded by different judge versions. [summarize.ts](../eval/answers/summarize.ts) now refuses to.
- **Keep held-out answers unread** until a decision is made. The v1 analysis read only answerable and seen off-topic transcripts, so the held-out set is still valid for testing v2.

### Round 2 (v2): scope by subject, and hitting the eval's resolution limit

v2 kept v1's strict decline but judged scope by **who governs the subject**, with an explicit rule that a passage governing the situation answers the question even when the words differ ([v2/change.md](../.claude/hillclimb/answer-quality/v2/change.md)).

| | baseline | v1 | v2 |
|---|---|---|---|
| Off-topic **held-out** right behavior | 40% | 80% | 60% |
| Off-topic seen right behavior | 40% | 80% | 80% |
| Answerable right behavior | **89%** | 80% | 82% |
| Answerable wrongly declined | **0/55** | 4/55 | 2/55 |
| Answerable faithfulness | 89% | 83% | 88% |

v2 fixed 5 of v1's 6 lost answerable questions and restored faithfulness. Its 3 new misses weren't refusals: it cited the Advisory Circular instead of the binding rule, a choice that varies from run to run. **Neither version passes the guardrails, so production keeps the baseline.**

The bigger lesson is about **resolution**. With 10 held-out off-topic questions and one run per question, v1's 8/10 vs v2's 6/10 is inside a ±30-point noise band. Part of the answerable drop comes from run-to-run variation in which source the model cites. The same question can flip between runs (g10 answered in the v2 canary but declined in the full v2 run). At this point another prompt tweak would be decided largely by chance. The right next move is more measurement, not more prompt editing: repeat each variant (reps) and add more held-out questions, then decide. This is why serious eval work budgets reps from the start.

Also surfaced: off-topic case **o04 may be mislabelled**. The Advisory Circular's spectrum-authorization section (¶ B.6) discusses the FCC rules it asks about. Labels deserve the same scrutiny as models.

### Second rep: what more measurement settled

Every variant was run a second time (150 answers each). Scores below average both runs per question and are paired against the baseline (✱ = 95% interval excludes zero):

| | baseline | v1 | v2 |
|---|---|---|---|
| Off-topic **held-out** right behavior | 40% | **75%** (+35 ✱) | 65% (+25) |
| Off-topic seen right behavior | 45% | 75% (+30) | **85%** (+40 ✱) |
| Answerable right behavior | **89%** | 78% (−11 ✱) | 83% (−6 ✱) |
| Answerable wrongly declined | **0 / 110 answers** | 9 / 110 (6 questions) | 2 / 110 (same 2 questions) |
| Off-topic held-out faithfulness | 73% | 75% | **90%** (+17 ✱) |
| Questions flipping between reps | 4% | 8% | 7% |

- **The baseline run twice is the noise control.** Its answerable right behavior was 89% in both reps, with zero answerable flips. So the answerable drops for v1 and v2 are real, not noise. In the same control, answerable *faithfulness* moved 89% → 83% with nothing changed. So faithfulness differences of about 6 points between variants are noise. Measure the noise of each metric separately.
- **v1's off-topic gain is real** (now significant), and **v2 is better than v1 on every guardrail** (half the answerable cost, a quarter of the wrongful declines, more faithful off-topic answers). The v1-vs-v2 off-topic difference stays within noise.
- **v2 vs baseline is a genuine trade-off:** about 2–3 more of 10 off-topic questions handled well, against about 3 of 55 in-scope questions handled worse. By the guardrails agreed before the experiment, **production keeps the baseline**. Deciding the guardrails *before* seeing results is what stops a team from talking itself into a regression.

**The meta-lesson: prompt wording moves you *along* a trade-off curve; it rarely moves the curve.** Telling the model to decline more buys off-topic quality with in-scope quality. To get both, change something structural:
- a **separate scope classifier** before answering, so one call decides "in scope?" and a second call answers with the normal prompt;
- **retrieval vocabulary fixes** for the questions v2 still refuses (named tests, everyday words for regulated terms);
- or a **stronger model**: an 8B local model following nuanced scope rules is near its limit, and the same prompts on Claude would likely sit on a better curve. That's measurable by rerunning these variants with an API key.

### Round 3 (v3): changing the architecture instead of the wording

v3 split the job in two ([v3/change.md](../.claude/hillclimb/answer-quality/v3/change.md)):
1. A short **scope-check call** (~2 s, thinking off). It first writes down *who sets the rules* for exactly what's asked (`governed_by`), then `in_scope`. Generating the reason before the verdict is a cheap chain of thought via JSON field order. The final decision is **computed in code**: in scope only if the named rule-maker is the FAA. While developing it, the model wrote "governed by a state or local government" and still said in-scope.
2. In scope → the **unchanged baseline prompt** answers. Out of scope → a **fixed template**: "The indexed FAA rules do not cover <topic>. <where to look>". Nothing to stretch or pad.

It was developed only on the seen questions. On those it went from 4/10 off-topic caught (plain yes/no) to 7/10 (+ `governed_by`) to 9/10 (+ decision in code), while keeping 54/55 answerable in scope.

**A third judge fix, found by analyzing v3.** The 8B judge labelled 5 of 18 *identical* template declines as unsupported claims, even though its rubric lists that exact sentence as a decline. Since "The indexed FAA rules do not cover …" is the app's documented decline format (also required by the v1/v2 prompts), **judge v3 grades it by rule**, along with an uncited pointer sentence right after it. A cited follow-up ("…However, under Part 107 [3]") is still judged; the acceptance test caught my first version of the rule excusing exactly that. The rule sits on top of stored verdicts, so all four variants were **re-scored from their saved transcripts in seconds** ([rescore.ts](../eval/answers/rescore.ts)), not re-judged for hours. Baseline: 0 changes; v1: 16; v2: 6; v3: 7.

### Final comparison (judge v3, 2 reps, paired; supersedes the earlier round tables)

| | baseline | v1 (prompt) | v2 (prompt) | **v3 (two-step)** |
|---|---|---|---|---|
| Off-topic **held-out** right behavior | 40% | **100%** (+60 ✱) | 80% (+40 ✱) | 60% (+20 ✱) |
| Off-topic seen right behavior | 45% | 90% | 85% | 90% |
| **Answerable** right behavior | **89%** | 78% (−11 ✱) | 83% (−6 ✱) | **89%** (±0) |
| Answerable wrongly declined | 0 / 110 | 15 / 110 | 5 / 110 | 2 / 110 (one question) |
| Run-to-run flips | 4% | 3% | 5% | **0%** |
| Median answer time | 5.6 s | 4.2 s | 5.2 s | 6.0 s |

What the whole experiment teaches:
- **Architecture moved the curve where wording couldn't.** v3 is the only variant that keeps in-scope quality exactly at the baseline (and the most consistent) while still improving off-topic handling. Splitting a hard instruction into two focused calls is one of the most reliable RAG techniques in practice.
- **But the two approaches fail differently.** v1's in-prompt check sees the retrieved passages and generalized to all 10 held-out off-topic questions. v3's classifier, developed on the seen set, scored 90% there but 60% on held-out. It missed activities co-governed by another body (a national park, city filming permits, privacy law) and FAA material outside the index. **Seen-vs-held-out gaps like that are the signature of tuning on what you've seen**, which is why the held-out set exists. Having now inspected those answers, that set is "spent": future rounds need fresh held-out questions.
- **Grader bugs shift conclusions.** Fixing the judge turned v1's held-out score from 75% to 100%. Every comparison here was re-graded under one judge version; summarize.ts refuses to compare across versions.
- Natural next steps: give v3's scope check the passage *text*, not just titles, and an explicit "FAA but not indexed" category; combine v3's architecture with v1's in-context check as a second line of defence; or try a stronger model for the scope step.

### Shipped: v3 in production

v3 now runs on the live site and in the CLI. There's one shared implementation of the scope check (`scopeCheckOpenAI` in [src/generate-openai.ts](../src/generate-openai.ts)), used by the eval, the CLI and mirrored in the browser, so **what was evaluated is what runs**:
- **Website, local mode:** the cloud function returns the sources, the scope-check prompt and the answer prompt. The browser runs the scope check on Ollama with the evaluated settings, then shows either the template decline or the streamed answer. Live check: "drone laws in Japan?" was declined in 3.3 s with a pointer to Japan's transport ministry; "lights at dusk?" passed the scope check in 2.6 s and was answered with § 107.29 cited.
- **Claude path (cloud function and CLI):** the same check runs with Claude before answering. It **fails open** on a refusal or unparseable output, because wrongly refusing a real question is the costlier mistake. *This path is not validated by the eval* (which used Qwen3-8B) and stays dormant until an API key is set; rerun the eval with Claude before trusting it.
- **A caution from the live test:** "Can I fly at Disneyland?" passed the scope check. That's arguably right, since the FAA restricts the airspace over Disney parks. But the answer was weak, because that standing restriction isn't in the index. A scope check only decides *whether* to answer; it can't fill gaps in what you indexed. Adding NOTAM/TFR data would be the real fix.
- The harness files changed while shipping (the scope check moved into a shared module), so the next eval run needs a fresh `--approve-harness`.

### Reality check: a fresh set of *real* questions

The held-out set was spent, so a new one was built differently: **24 questions the public actually sent the FAA** (faa.gov FAQ pages), excluding near-duplicates of anything tested before, labelled from the regulation text, reviewed and approved before running ([FRESH.md](../eval/answers/FRESH.md), committed unseen as `091b6b7`). Baseline and v3, 2 reps each:

| Fresh real questions | baseline | v3 |
|---|---|---|
| Answerable right behavior (15) | **47%** | 47% |
| Off-topic right behavior (9) | **6%** | 6% |

| Retrieval (deployed config) | Hit@1 | Hit@8 | MRR |
|---|---|---|---|
| Golden: written by the author | 51% | 97% | 0.70 |
| Holdout: written by the author | 75% | 85% | 0.78 |
| **Fresh: real users** | **13%** | **53%** | **0.27** |

This is the most important result in the project:
- **The author-written evals overestimated quality by a lot.** In-scope right behavior was 89% on my questions and 47% on real ones. 7 of 8 real-question failures are **retrieval misses**. Real people ask broad questions ("Who can fly a drone?", "Where can't you fly?", "How do I fly for work?"), while I had written specific ones in the regulations' own vocabulary, which is exactly what keyword and vector search like best. Hit@8 drops from 85–97% to 53%.
- **v3's scope check generalized to none of the real off-topic questions.** It said "governed by the FAA" for all 9, and it was right: they're FAA topics (authorization procedures, test administration, indoor flight, sighting reports, grants, public aircraft) that simply aren't in the index. That's the category v3 was already known to miss, and it's **what real off-topic traffic is made of**. My earlier off-topic sets (foreign countries, state law, products) reflected what I *imagined* users would ask.
- **The lesson every RAG team relearns:** build your eval from real user questions (logs, support tickets, public FAQs) as early as possible. A beautifully engineered eval on author-written questions can steer you very precisely in the wrong direction. Here, three rounds of prompt and architecture work optimized behaviors that real questions barely exercise, while the real bottleneck (retrieval on broad questions) went unmeasured.
- **What to work on next, in order:** (1) retrieval for broad questions: LLM query rewriting or multi-query with the local model, HyDE, a stronger embedding model or reranker; (2) an "is the answer actually in these passages?" check (groundedness) instead of "who governs this?"; (3) a second fresh set from the unused FAA FAQ questions to validate those changes, because this set has now been analyzed.

Run it yourself: `node eval/answers/run-eval.mjs --variant baseline --model drone-qwen`, then `node eval/answers/summarize.ts`. Any change to the harness files needs `--approve-harness` from a human first.

### Fixing retrieval for broad questions: three techniques, and a test set that said no

**Setup, done in this order on purpose:**
1. A **second fresh set** was frozen in git before any tuning (`e33c179`, [FRESH2.md](../eval/answers/FRESH2.md)). It holds 30 more real FAA FAQ questions (21 answerable, 9 off-topic), drawn from the FAQ's drone topic after removing questions already used, near-duplicates and questions that only make sense in context. Off-topic questions were a seeded random sample. This is the **test set**.
2. Tuning used **dev sets** only: golden, holdout and the first fresh set (it had been analysed, so it's dev now). That's 70 answerable questions.
3. The method to ship was **chosen and committed before the test set was run** (`f21c571`).

**The three techniques** ([supabase/functions/_shared/rewrite.ts](../supabase/functions/_shared/rewrite.ts), [eval/retrieval-llm.ts](../eval/retrieval-llm.ts)) all run on the free local model:

| Technique | When the LLM runs | Idea |
|---|---|---|
| Multi-query | every question (~2 s) | split the question into 3 specific searches in the rules' vocabulary, search each, fuse with RRF |
| HyDE | every question (~2 s) | write a fake regulation-style passage that would answer it, and search with that too |
| doc2query | once, at index time (12 min for 359 passages) | write 4 everyday questions each passage answers ("Do I need a pilot certificate to fly a drone?" for § 107.12) and match user questions against them |

**Dev results** (70 questions pooled; Hit@8 = the right rule reaches the model):

| Method | Hit@8 | Hit@3 | MRR |
|---|---|---|---|
| Deployed baseline | 84% | 74% | 0.635 |
| Multi-query | 80% | 71% | 0.604 |
| HyDE | 89% | 77% | 0.671 |
| **doc2query, vector matching** (chosen) | **89%** | **80%** | **0.686** |
| doc2query + HyDE | 89% | 81% | 0.717 |

The rule for choosing was "best pooled result with no losses, and prefer no query-time LLM unless something is clearly better". doc2query gained 3 questions and lost none. Adding HyDE gained 4 and lost 1, which isn't clearly better and costs ~2 s per question. So doc2query was committed as the pick.

**Test results** (21 real questions, run once):

| Method | Hit@8 | Hit@3 | MRR |
|---|---|---|---|
| **Deployed baseline** | **90%** | 57% | 0.559 |
| doc2query (the pre-registered pick) | 81% | 67% | 0.587 |
| HyDE | 95% | 62% | 0.575 |
| doc2query + HyDE | 95% | 71% | 0.612 |

**The pick failed, so nothing shipped.** doc2query ranked the right rule higher more often (top 3: 57% → 67%), but it pushed two registration questions out of the top 8. Both sat at the cutoff: rank 7 for the baseline, 9–14 for doc2query. That's a reshuffle, not a disaster, but it isn't the clear win the dev sets suggested. doc2query + HyDE did best on the test set. Choosing it *now* would mean picking the winner on the test set, which is exactly what a test set must not be used for. It's the candidate for the next round, and that round needs a third fresh set.

What this round taught:
- **Question mix beats method.** The same baseline found the right rule for **53%** of the first real set and **90%** of the second. The first set included three deliberately broad beginner questions from faa.gov/dronefaq ("Who can fly a drone?", "When can you fly?", "Where can't you fly?"). The second is mostly FAQ detail questions (registration, the knowledge test, airspace). So "retrieval is the bottleneck" was true *for broad beginner questions*, not for real questions in general. Pooled over both real sets, the baseline finds the rule for 27 of 36 (75%).
- **Small sets mislead.** With 15–21 questions, one question moves a score by 5–7 points. A 3-question dev gain is not a finding until a fresh set agrees.
- **Never search with an LLM's guessed citations.** 173 of 210 rewritten queries and 64 of 70 HyDE passages named sections or documents, often wrongly. "Can I drop objects?" became searches for "107.33, 107.31, 107.53"; the rule is § 107.23. Keyword search matches such tokens exactly, and that's why multi-query *hurt* (holdout Hit@8 85% → 70%). Stripping citations in code (`stripCitations`) fixed most of the rewrite damage. It *hurt* HyDE, though, whose guessed document names ("49 U.S.C. 44809") often pointed at the right source. LLM text in a search pipeline needs the same scepticism as user input.
- **The real wall is recall with a small embedding model.** For "Who can fly a drone?" the right rules (§§ 107.12, 107.61) aren't even in the top 40. gte-small matches "drone" more than meaning, so it ranks "What is considered a small drone?" above "Do I need a pilot certificate to fly a drone?". No reranker can fix a passage that was never retrieved. The fixes that could are a stronger embedding model, which means embedding outside the Supabase runtime, or HyDE only for broad questions. Both need a fresh set to validate.

Reproduce: `npm run doc2query` (writes `data/doc-questions.json`), then `npm run eval:llm`. Every LLM output is cached in `eval/cache/llm-retrieval.json`, so reruns are free and identical. `--test` adds the test set; it has now been used.

### The second real set through the full answer eval

The 30 questions of the second real set (21 answerable, 9 off-topic) then went through generation and the judge: baseline and v3, 2 runs each.

| Right behavior | First real set (baseline / v3) | Second real set (baseline / v3) |
|---|---|---|
| Answerable | 47% / 47% | **86%** / 81% |
| Off-topic | 6% / 6% | 22% / 22%* |

| Faithful (answerable questions) | baseline | v3 |
|---|---|---|
| My own questions | 86% | 86% |
| First real set | 66% | 65% |
| Second real set | 69% | 73% |

\*After correcting one grading error: the judge labelled a correct decline phrased "is not specified in the indexed rules" as an unsupported claim, in all 4 runs of that question. As graded, 11% / 11%.

What it adds to the picture:
- **When retrieval finds the rule, the answers behave well.** 86% is close to the 89% on my own questions. The two real sets differ because their retrieval differed (53% vs 90% Hit@8), not because generation got worse.
- **Faithfulness is the real-world gap: about 70% vs 86%.** The worst answers come on questions the documents only partly answer, where the model fills the gap with confident claims of its own:
  - Asked whether a Part 107 certificate can satisfy a Section 333 exemption, it said "permissible". The FAA says no.
  - It applied small-drone registration rules (Part 48) to a drone over 55 lb.
  - It described features of the test-center website that the passage never mentions.

  "Right behavior" passes all three, because it only checks that a correct section was cited. **This is why an eval needs a faithfulness metric, not just "did it cite the right rule".**
- **v3's scope check adds nothing on real questions, and cost one wrongful decline.** It called DroneZone, the FAA's own registration website, "a private company or association" and declined a real registration question in both runs. Across both real sets it caught 1 of 18 off-topic questions. They're FAA topics that simply aren't indexed, and "who sets the rules?" can't detect that by design. v3 only helps with clear-cut out-of-jurisdiction questions (other countries, state law), which real FAQ traffic rarely contains.
- **Both remaining real-world failures are one question in disguise: is the answer actually in these passages?** Unsupported claims on partly covered questions, and answers to FAA topics that aren't indexed, would both be caught by a groundedness check. That's the evidence-backed next step. It replaces the imagined one (jurisdiction) that v3 was built for.

## 7. Next experiments to try in this repo

1. Set `ANTHROPIC_API_KEY` and run `npm run contextualize && npm run index && npm run eval` to measure LLM Contextual Retrieval against the current headers.
2. Swap MiniLM for a stronger reranker (`bge-reranker-v2-m3` locally, or a hosted rerank API) and see whether reranking flips from negative to positive.
3. Add multi-turn chat with LLM query rewriting, and add follow-up questions to the eval set.
4. Write 30 more holdout questions from real pilot forum questions, which gives a better estimate than 20.
5. ~~Build an answer-faithfulness judge~~ Done (§6). Next on that eval:
   - ~~v1, v2, v3 + 2nd reps, ship v3, fresh real-question set~~ Done. The fresh set showed retrieval misses on broad questions (Hit@8 53%).
   - ~~Multi-query, HyDE, doc2query, validated on a second frozen fresh set~~ Done (§6): none beat the baseline reliably, so nothing shipped.
   - ~~Second real set through the answer eval~~ Done (§6): answerable 86%, faithfulness ~70% on real questions, v3 adds nothing there. **Next:** a groundedness check ("is the answer in these passages?") to replace "who governs"; a third fresh set (or real questions from `ask_log` once the site has traffic) to validate it and to test doc2query + HyDE; a judge rule for free-form decline phrasing ("not specified in the indexed rules").
   - ~~Judge fixes~~ Done (judge v2, v3 + loop guard).
   - **Calibrate the judge** by re-grading the baseline with Claude (`JUDGE_MODEL`, after adding an API key) and reporting agreement.
   - Run **2 reps** to measure run-to-run noise.
