# Drone Rules Assistant: a production-style RAG demo

Ask questions about U.S. FAA small-drone rules and get answers where every claim links to the regulation it came from.

- **Live app:** https://jk01012027.github.io/drone-rules-rag/
- **API:** `POST https://huskvceitxdqwgcieyok.supabase.co/functions/v1/ask` with `{"question": "..."}` (Server-Sent Events)
- **Learning guide:** [docs/RAG-GUIDE.md](docs/RAG-GUIDE.md) covers which RAG techniques exist in 2026, which one suits which kind of project and why, and what this project measured.

## Why this niche

Several hundred thousand certificated U.S. remote pilots fly under FAA Part 107, and far more recreational flyers fly under 49 U.S.C. § 44809. The rules are spread across three CFR parts, a statute and a 100-page advisory circular, and they change: Remote ID, night operations, flying over people and recurrent training all changed in 2021–2023. Pilots ask the same questions constantly ("can I fly at night?", "do I need a license for fun?"). General chatbots answer from memory and get numbers wrong. The niche also works well for a demo:

| Need | Why it fits |
|---|---|
| Answers must be traceable | Every rule has a citation (14 CFR § 107.29), which suits RAG citations |
| Content can be redistributed | U.S. federal works are public domain |
| Mixed, messy formats | XML (eCFR), HTML (US Code), PDF (advisory circular): realistic ingestion |
| Authority matters | Binding regulation vs. non-binding guidance, a real retrieval problem |
| It changes | Pinned eCFR date plus a re-ingest pipeline |

## Architecture

```
                 ┌──────────────── offline (your laptop) ────────────────┐
 eCFR XML ──┐    │ parse by structure → chunk (≤460 tokens, contextual   │
 US Code ───┼──► │ header) → embed (gte-small, transformers.js) → index  │──► upload (token-protected RPC)
 FAA PDF ───┘    │ eval/retrieval.ts measures every technique            │          │
                 └───────────────────────────────────────────────────────┘          ▼
                                                                   ┌─────── Supabase (Postgres) ───────┐
 Browser (GitHub Pages) ── POST /ask ──► Edge Function (Deno) ───► │ chunks: tsvector + pgvector(HNSW) │
        ▲                                │ rate limit (ask_log)    │ hybrid_search(): weighted RRF     │
        │      SSE: sources, text,       │ thesaurus expansion     └───────────────────────────────────┘
        └──── citations, done ───────────│ gte-small (in-runtime)
                                         │ authority quota (≥3 binding rules)
                                         │ scope check ("who sets the rules?", decided in code)
                                         │   out of scope → fixed template decline
                                         └─► in scope → Claude (claude-opus-5-5) with search_result blocks → native citations
                                             (local mode: the browser runs the scope check + answer on Ollama)
```

## Quickstart (local, no cloud needed)

```powershell
npm install
npm run fetch          # download the 5 official sources into data/raw
npm run index          # parse → chunk → embed → data/index.json (~5 min on CPU)
npm run eval:fast      # compare BM25 / dense / hybrid / expansion / quota on 55 labelled questions
npm run ask -- --retrieve-only "Can I fly at night?"
```

To generate answers locally, put `ANTHROPIC_API_KEY=...` in `.env` and run `npm run ask -- "Can I fly at night?"`.

`data/index.json` is committed, so `npm run eval` and `npm run ask` work right after `npm install`.

### Free local answers with an open model (Ollama)

```powershell
winget install Ollama.Ollama
```
```powershell
ollama pull qwen3:8b
```
```powershell
ollama create drone-qwen -f ollama/Modelfile
```
```powershell
npm run ask:local -- "Can I fly at night?"
```

`--local` sends the same retrieved passages to any **OpenAI-compatible** endpoint ([src/generate-openai.ts](src/generate-openai.ts)). Point it elsewhere with `.env`:

| Backend | `OPENAI_COMPAT_BASE_URL` | `OPENAI_COMPAT_MODEL` | `OPENAI_COMPAT_API_KEY` |
|---|---|---|---|
| Ollama (default, free, offline) | `http://localhost:11434/v1` | `drone-qwen` | – |
| DeepSeek-V4-Pro on your own GPUs (vLLM/SGLang) | `http://<server>:8000/v1` | `deepseek-ai/DeepSeek-V4-Pro` | – |
| DeepSeek-V4-Pro via OpenRouter | `https://openrouter.ai/api/v1` | `deepseek/deepseek-v4-pro` | your key |

**On the website:** switch *Answer engine* to **Local model (this PC)**. Search still runs in Supabase (`generate: false` returns the sources plus the ready-made prompt), and your browser streams the answer from Ollama on `localhost`, so it costs $0. Ollama only accepts web pages it trusts, so allow the site once: set the user environment variable `OLLAMA_ORIGINS=https://jk01012027.github.io` (or your own Pages origin) and restart Ollama. Other websites still get `403`. Chrome may also ask whether the site can access devices on your local network; allow it.

DeepSeek-V4-Pro has 1.6T parameters (an 865 GB download), so it needs a multi-GPU server and can't run on a desktop PC. An 8B model runs on an ordinary PC. If `ollama pull` fails behind a VPN in fake-IP mode, see the workaround in [ollama/Modelfile](ollama/Modelfile). Open models have no native citation feature, so this path asks for `[n]` citations in the prompt and then **validates** them (flagging invented numbers or uncited answers). That catches fewer errors than Claude's native citations.

### Answer-quality eval

Measures the generated answers, not just retrieval. It covers 75 questions (55 answerable, 20 off-topic, half of them held out); each answer sentence is checked against its cited passage by an LLM judge, and it costs $0 with the local model. Four pipeline versions were compared with 2 runs each. The shipped **v3** adds a separate scope check before answering: in-scope quality stays at the baseline (89%) while off-topic handling improves (held-out 40% → 60%, seen 45% → 90%). A fresh set of **24 real questions from the FAA's public FAQ** then showed the author-written evals were too optimistic: real in-scope questions score 47% (vs 89%) because retrieval finds the right rule in the top 8 only 53% of the time. A follow-up tried three fixes for broad questions (multi-query rewriting, HyDE, doc2query) on the local model. It picked one on dev sets and checked it once on a second frozen set of 21 real questions. The pick didn't beat the baseline, which already scored 90% on that set, so **nothing shipped**. The bigger lesson is that the mix of questions in an eval set moved the score far more than any technique did. Run through the full answer eval, that second real set scores 86% on answerable questions. But only about 70% of claims on real questions are fully supported by their passage, versus 86% on author-written ones. v3's scope check added nothing on real questions, so the next step is a check for whether the answer is actually in the retrieved passages. See [docs/RAG-GUIDE.md §6](docs/RAG-GUIDE.md) for the design, the judge validation and every round.

```powershell
node eval/answers/judge-check.ts
```
```powershell
node eval/answers/run-eval.mjs --variant baseline --model drone-qwen
```
```powershell
node eval/answers/summarize.ts
```

The runner refuses to start after any harness change until a human re-runs it with `--approve-harness`.

## Deploying your own copy

1. Create a Supabase project and run [supabase/migrations/001_init.sql](supabase/migrations/001_init.sql) (SQL editor or `supabase db push`).
2. Insert an ingest token hash: `insert into private.ingest_tokens values (encode(digest('<random>', 'sha256'), 'hex'));`, then put `INGEST_TOKEN=<random>`, `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` in `.env` and run `npm run upload`. Ingest is closed by default ([002_close_ingest.sql](supabase/migrations/002_close_ingest.sql)): grant `execute` on `ingest_chunks` to `anon` before uploading and revoke it afterwards.
3. Deploy the function: `npx supabase functions deploy ask --no-verify-jwt --project-ref <ref>`.
4. Set secrets in Supabase (Dashboard → Edge Functions → Secrets, or `npx supabase secrets set`):
   - `ANTHROPIC_API_KEY`: required for generated answers. Without it the API runs in **retrieval-only mode**.
   - `ALLOWED_ORIGINS`: e.g. `https://<you>.github.io`, which locks CORS to your site (default `*`).
5. Change `API_URL` in [web/index.html](web/index.html), push, and the GitHub Action publishes `web/` to Pages.

## Cost and safety rails

- Embeddings: **$0**. gte-small runs inside the Supabase edge runtime and on your laptop.
- Generation: about 3–4k input and a few hundred output tokens per question on Claude Opus 5.5. That's roughly $0.02–0.04 per answer (measure with the `ask_log` table).
- Abuse limits in Postgres: 15 questions/hour per IP and 400/day globally (`check_rate_limit`). That caps the worst case at roughly $10–15/day. Tune it in SQL.
- `max_tokens: 8000` hard cap per request. Questions are limited to 500 characters.
- RLS is on with no public policies. The browser can only call the Edge Function, and search functions can't be called with the public key.
- Only a salted hash of each IP is stored.

## Project map

| Path | What it teaches |
|---|---|
| [src/parsers.ts](src/parsers.ts) | Structure-aware parsing of XML / HTML / PDF |
| [src/chunk.ts](src/chunk.ts) | Token-aware chunking and contextual chunk headers |
| [src/embed.ts](src/embed.ts) | Embedding model choice; same model at index and query time |
| [src/search.ts](src/search.ts) | BM25, dense, RRF fusion, weighting, cross-encoder rerank, authority quota |
| [supabase/functions/_shared/expand.ts](supabase/functions/_shared/expand.ts) | Query expansion against vocabulary mismatch |
| [supabase/functions/_shared/prompt.ts](supabase/functions/_shared/prompt.ts) | Grounding prompt and native citations (`search_result` blocks) |
| [supabase/migrations/001_init.sql](supabase/migrations/001_init.sql) | Hybrid search in one SQL query; RLS; rate limiting; secure ingest |
| [supabase/functions/ask/index.ts](supabase/functions/ask/index.ts) | Production endpoint: streaming SSE, fallbacks, logging |
| [eval/](eval/) | Golden and held-out question sets; retrieval metrics |
| [scripts/contextualize.ts](scripts/contextualize.ts) | Optional LLM "Contextual Retrieval" with prompt caching |

*General information, not legal advice. Always check faa.gov/uas and current NOTAMs/TFRs before flying.*
