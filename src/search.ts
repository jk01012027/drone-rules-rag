// Local retrieval engine (used by the eval harness and the local CLI).
// The deployed version does the same thing inside Postgres — see
// supabase/migrations/001_init.sql (hybrid_search) — but having it in plain code
// makes every step visible and lets us *measure* each technique offline.
//
//   query ─> expand ─┬─ keyword (BM25) ─┐
//                    │                  ├─ Reciprocal Rank Fusion ─> rerank? ─> authority quota ─> top-k
//                    └─ dense (vectors) ┘
import { readFileSync } from "node:fs";
import { AutoModelForSequenceClassification, AutoTokenizer, type PreTrainedModel, type PreTrainedTokenizer } from "@huggingface/transformers";
import { embed } from "./embed.ts";
import { indexText, type Chunk } from "./chunk.ts";
import { expandQuery } from "../supabase/functions/_shared/expand.ts";

export interface Hit {
  chunk: Chunk;
  score: number;
  ranks: { bm25?: number; dense?: number; rerank?: number };
}

export function loadIndex(path = "data/index.json"): Chunk[] {
  return JSON.parse(readFileSync(path, "utf8")).chunks;
}

// ---------------- BM25 (keyword / lexical) ----------------
// Why keep a 30-year-old algorithm? Exact tokens matter enormously in regulations:
// "107.29", "LAANC", "Category 2", "ADS-B". Dense embeddings blur such tokens;
// BM25 nails them. It is also free, fast and explainable.
const STOP = new Set("a an the of to in on for and or is are be by with as at from this that it its i my me can do does may what when where which who how if not no any your you we our under than then there their".split(" "));

export function tokenize(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/§/g, " ")
    .split(/[^a-z0-9.\-]+/)
    .map((t) => t.replace(/^[.\-]+|[.\-]+$/g, ""))
    .filter((t) => t && !STOP.has(t))
    .map(stem);
}
// Tiny suffix-stripper (Postgres uses the proper Snowball stemmer).
function stem(t: string) {
  if (/\d/.test(t) || t.length < 5) return t;
  return t.replace(/(ations?|ings?|edly|ies|es|s|ed|ly)$/, (m) => (m === "ies" ? "y" : ""));
}

export class BM25 {
  private docs: string[][];
  private df = new Map<string, number>();
  private avgdl: number;
  private k1: number;
  private b: number;
  constructor(texts: string[], k1 = 1.2, b = 0.75) {
    this.k1 = k1;
    this.b = b;
    this.docs = texts.map(tokenize);
    for (const d of this.docs) for (const t of new Set(d)) this.df.set(t, (this.df.get(t) ?? 0) + 1);
    this.avgdl = this.docs.reduce((s, d) => s + d.length, 0) / this.docs.length;
  }
  scores(query: string): number[] {
    const q = tokenize(query);
    const N = this.docs.length;
    return this.docs.map((d) => {
      let s = 0;
      for (const t of q) {
        const f = d.filter((x) => x === t).length;
        if (!f) continue;
        const idf = Math.log(1 + (N - this.df.get(t)! + 0.5) / (this.df.get(t)! + 0.5));
        s += idf * ((f * (this.k1 + 1)) / (f + this.k1 * (1 - this.b + (this.b * d.length) / this.avgdl)));
      }
      return s;
    });
  }
}

// ---------------- helpers ----------------
const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0); // vectors are L2-normalised
function rankOrder(scores: number[], limit: number): number[] {
  return scores
    .map((s, i) => [s, i] as const)
    .filter(([s]) => s > 0)
    .sort((a, b) => b[0] - a[0])
    .slice(0, limit)
    .map(([, i]) => i);
}

// ---------------- the engine ----------------
export interface SearchConfig {
  bm25?: boolean; // keyword retrieval
  dense?: boolean; // vector retrieval
  expand?: boolean; // thesaurus query expansion (keyword side + vector side)
  rerank?: boolean; // cross-encoder rerank of the fused top candidates
  bindingQuota?: number; // guarantee N regulation/statute chunks in the top-k
  k?: number;
  candidates?: number; // how many each retriever contributes before fusion
  rrfK?: number;
  bm25Weight?: number; // weighted RRF: how much the keyword list counts vs the vector list (1.0)
}
// The deployed configuration (chosen by eval/retrieval.ts — see docs/RAG-GUIDE.md).
export const DEFAULT_CONFIG: SearchConfig = { bm25: true, dense: true, expand: true, bm25Weight: 0.5, rerank: false, bindingQuota: 3, k: 8 };

export class SearchEngine {
  private bm25: BM25;
  chunks: Chunk[];
  constructor(chunks: Chunk[]) {
    this.chunks = chunks;
    this.bm25 = new BM25(chunks.map(indexText));
  }

  async search(query: string, cfg: SearchConfig = DEFAULT_CONFIG): Promise<Hit[]> {
    const { bm25 = true, dense = true, expand = false, rerank: doRerank = false, bindingQuota = 0, k = 8, candidates = 40, rrfK = 60, bm25Weight = 1 } = cfg;
    const q = expand ? expandQuery(query) : query;

    // 1) Two independent retrievers, each returns a ranked list of candidates.
    const bmOrder = bm25 ? rankOrder(this.bm25.scores(q), candidates) : [];
    let denseOrder: number[] = [];
    if (dense) {
      const [qv] = await embed([q]);
      denseOrder = rankOrder(this.chunks.map((c) => dot(qv, c.embedding!)), candidates);
    }

    // 2) Reciprocal Rank Fusion: score = sum of 1/(rrfK + rank). It only uses *ranks*,
    //    so we never have to normalise BM25 scores (unbounded) against cosine (-1..1).
    //    With a single retriever this reduces to that retriever's own order.
    const fused = new Map<number, Hit>();
    const add = (order: number[], key: "bm25" | "dense", w: number) =>
      order.forEach((i, r) => {
        const h = fused.get(i) ?? { chunk: this.chunks[i], score: 0, ranks: {} };
        h.score += w / (rrfK + r + 1);
        h.ranks[key] = r + 1;
        fused.set(i, h);
      });
    add(bmOrder, "bm25", bm25Weight);
    add(denseOrder, "dense", 1);
    let ranked = [...fused.values()].sort((a, b) => b.score - a.score);

    // 3) Cross-encoder reranking: reads (query, passage) *together* — far more accurate
    //    than comparing two independent vectors, but ~100x slower, so only the top 20
    //    fused candidates are reranked. "Retrieve wide, rerank narrow."
    if (doRerank) {
      const pool = ranked.slice(0, 20);
      const scores = await rerank(query, pool.map((h) => indexText(h.chunk)));
      pool.forEach((h, i) => (h.score = scores[i]));
      ranked = pool.sort((a, b) => b.score - a.score);
      ranked.forEach((h, r) => (h.ranks.rerank = r + 1));
    }

    // 4) Authority quota (metadata-aware selection): the Advisory Circular is 64% of the
    //    corpus and paraphrases the rules in friendlier words, so it often outranks the
    //    binding text. For a compliance answer we *must* show the actual rule, so we
    //    guarantee the best N regulation/statute chunks a seat in the final top-k.
    return bindingQuota ? applyQuota(ranked, k, bindingQuota) : ranked.slice(0, k);
  }
}

const isBinding = (h: Hit) => h.chunk.authority !== "guidance";
export function applyQuota(ranked: Hit[], k: number, quota: number): Hit[] {
  const keep = new Set(ranked.filter(isBinding).slice(0, quota));
  for (const h of ranked) if (keep.size < k) keep.add(h);
  return ranked.filter((h) => keep.has(h)); // preserve rank order
}

// ---------------- reranker ----------------
const RERANK_MODEL = "Xenova/ms-marco-MiniLM-L-6-v2";
let rrTok: PreTrainedTokenizer | null = null;
let rrModel: PreTrainedModel | null = null;
export async function rerank(query: string, passages: string[]): Promise<number[]> {
  rrTok ??= await AutoTokenizer.from_pretrained(RERANK_MODEL);
  rrModel ??= await AutoModelForSequenceClassification.from_pretrained(RERANK_MODEL, { dtype: "fp32" });
  const inputs = rrTok(new Array(passages.length).fill(query), { text_pair: passages, padding: true, truncation: true, max_length: 384 });
  const { logits } = await rrModel(inputs);
  return (logits.tolist() as number[][]).map((r) => r[0]);
}
