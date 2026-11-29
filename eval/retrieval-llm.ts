// LLM-assisted retrieval experiment: does multi-query rewriting, HyDE or doc2query fix
// the broad real-world questions that plain hybrid search misses?
//
//   node scripts/doc2query.ts            # once: writes data/doc-questions.json
//   node eval/retrieval-llm.ts           # dev sets only
//   node eval/retrieval-llm.ts --test    # ALSO the frozen second fresh set: run once, at the end
//
// Sets
//   golden, holdout  author-written (golden was used to tune the thesaurus)
//   fresh            15 real FAA FAQ questions; analysed after the last round, so now DEV
//   fresh2           21 real FAA FAQ questions, frozen in git before this work = the TEST set
//
// Query-time LLM outputs are cached in eval/cache/llm-retrieval.json (greedy decoding,
// so a rerun gives the same numbers and costs nothing).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { SearchEngine, loadIndex, DEFAULT_CONFIG, type Hit } from "../src/search.ts";
import { configFromEnv } from "../src/generate-openai.ts";
import { hydePassage, rewriteQueries } from "../src/rewrite.ts";
import { stripCitations } from "../supabase/functions/_shared/rewrite.ts";

type Q = { q: string; expect: string[]; kind?: string };
const load = (f: string): Q[] => JSON.parse(readFileSync(f, "utf8")).filter((x: Q) => (x.kind ?? "answerable") === "answerable");
const TEST = process.argv.includes("--test");
const sets: Record<string, Q[]> = {
  golden: load("eval/golden.json"),
  holdout: load("eval/holdout.json"),
  "fresh (dev)": load("eval/fresh-holdout.json"),
  ...(TEST ? { "FRESH2 (test)": load("eval/fresh2-holdout.json") } : {}),
};

const questions = !process.argv.includes("--no-d2q") && existsSync("data/doc-questions.json") ? JSON.parse(readFileSync("data/doc-questions.json", "utf8")) : undefined;
const engine = new SearchEngine(loadIndex(), questions);
const cfg = configFromEnv();

// ---- query-time LLM calls, cached
const CACHE = "eval/cache/llm-retrieval.json";
mkdirSync("eval/cache", { recursive: true });
const cache: { model: string; rewrite: Record<string, string[]>; hyde: Record<string, string>; ms: Record<string, number[]> } = existsSync(CACHE)
  ? JSON.parse(readFileSync(CACHE, "utf8"))
  : { model: cfg.model, rewrite: {}, hyde: {}, ms: { rewrite: [], hyde: [] } };
async function cached<T>(kind: "rewrite" | "hyde", q: string, f: () => Promise<T>): Promise<T> {
  const store = cache[kind] as Record<string, T>;
  if (!(q in store)) {
    const t = Date.now();
    store[q] = await f();
    cache.ms[kind].push(Date.now() - t);
    writeFileSync(CACHE, JSON.stringify(cache, null, 1));
  }
  return store[q];
}
const rw = (q: string) => cached("rewrite", q, () => rewriteQueries(cfg, q));
const hy = (q: string) => cached("hyde", q, () => hydePassage(cfg, q));

if (process.argv.includes("--warm")) {
  // Fill the LLM cache only (e.g. while scripts/doc2query.ts is still running).
  for (const qs of Object.values(sets)) for (const g of qs) await rw(g.q), await hy(g.q);
  console.log(`cache warm: ${Object.keys(cache.rewrite).length} rewrites, ${Object.keys(cache.hyde).length} HyDE passages`);
  process.exit(0);
}

// LLM text with its guessed citations removed (empty results are dropped).
const clean = (xs: string[]) => xs.map(stripCitations).filter(Boolean);
const rwC = async (q: string) => clean(await rw(q));
const hyC = async (q: string) => clean([await hy(q)]);

const DQ = { ...DEFAULT_CONFIG, docQBm25: true, docQDense: true };
const METHODS: Record<string, (q: string) => Promise<Hit[]>> = {
  "A deployed (baseline)": (q) => engine.search(q, DEFAULT_CONFIG),
  "B multi-query (raw)": async (q) => engine.searchMulti([q, ...(await rw(q))]),
  "C HyDE (raw)": async (q) => engine.searchMulti([q, await hy(q)]),
  "D multi-query + HyDE (raw)": async (q) => engine.searchMulti([q, ...(await rw(q)), await hy(q)]),
  "B2 multi-query, no citations": async (q) => engine.searchMulti([q, ...(await rwC(q))]),
  "C2 HyDE, no citations": async (q) => engine.searchMulti([q, ...(await hyC(q))]),
  "D2 both, no citations": async (q) => engine.searchMulti([q, ...(await rwC(q)), ...(await hyC(q))]),
  ...(questions
    ? {
        "E doc2query": (q: string) => engine.search(q, DQ),
        "F doc2query, keyword only": (q: string) => engine.search(q, { ...DEFAULT_CONFIG, docQBm25: true }),
        "G doc2query, vector only": (q: string) => engine.search(q, { ...DEFAULT_CONFIG, docQDense: true }),
        "H doc2query + HyDE (C2)": async (q: string) => engine.searchMulti([q, ...(await hyC(q))], DQ),
        "I doc2query vector + HyDE raw": async (q: string) => engine.searchMulti([q, await hy(q)], { ...DEFAULT_CONFIG, docQDense: true }),
      }
    : {}),
};

type Row = { hit1: number; hit3: number; hit8: number; mrr: number; ranks: number[] };
const results: Record<string, Record<string, Row>> = {};
for (const [setName, qs] of Object.entries(sets)) {
  results[setName] = {};
  for (const [m, run] of Object.entries(METHODS)) {
    const ranks: number[] = [];
    for (const g of qs) {
      const hits = await run(g.q);
      ranks.push(hits.findIndex((h) => g.expect.includes(h.chunk.ref)) + 1); // 0 = miss
    }
    const n = qs.length;
    results[setName][m] = {
      hit1: ranks.filter((r) => r === 1).length / n,
      hit3: ranks.filter((r) => r && r <= 3).length / n,
      hit8: ranks.filter((r) => r).length / n,
      mrr: ranks.reduce((s, r) => s + (r ? 1 / r : 0), 0) / n,
      ranks,
    };
    process.stdout.write(".");
  }
}

const p = (x: number) => `${(x * 100).toFixed(0)}%`.padStart(5);
for (const [setName, rows] of Object.entries(results)) {
  console.log(`\n\n${setName.toUpperCase()} (${sets[setName].length} answerable questions)`);
  console.log("method".padEnd(30) + " Hit@1  Hit@3  Hit@8   MRR");
  for (const [m, r] of Object.entries(rows)) console.log(`${m.padEnd(30)} ${p(r.hit1)}  ${p(r.hit3)}  ${p(r.hit8)}  ${r.mrr.toFixed(3)}`);
}

// Per-question view of the real-question sets: what each method changed.
for (const setName of Object.keys(sets).filter((s) => /fresh/i.test(s))) {
  console.log(`\n${setName}: rank of the first correct passage (· = not in top 8)`);
  const names = Object.keys(METHODS);
  console.log(`${"".padEnd(62)} ${names.map((n) => n.split(" ")[0].padStart(3)).join("")}`);
  sets[setName].forEach((g, i) => console.log(`${g.q.slice(0, 60).padEnd(62)} ${names.map((n) => String(results[setName][n].ranks[i] || "·").padStart(3)).join("")}`));
}

const med = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : NaN);
console.log(`\nLLM latency on this PC (${cache.model}), median of calls made so far: rewrite ${(med(cache.ms.rewrite) / 1000).toFixed(1)} s, HyDE ${(med(cache.ms.hyde) / 1000).toFixed(1)} s`);
if (TEST) console.log("\nThe test set has now been used. Report these numbers; do not tune on them.");
writeFileSync(`eval/results-llm${TEST ? "-test" : ""}.json`, JSON.stringify({ at: new Date().toISOString(), model: cache.model, results }, null, 2));
