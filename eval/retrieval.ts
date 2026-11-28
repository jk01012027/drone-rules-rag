// Retrieval evaluation: compare techniques on labelled question sets.
//
//   node eval/retrieval.ts            # all configs (rerank configs take a few minutes on CPU)
//   node eval/retrieval.ts --fast     # skip the slow cross-encoder configs
//
// Lesson: never pick RAG techniques by blog post. Write 30-100 realistic questions,
// label which source passages answer them, and measure. This costs $0 (no LLM calls)
// and is the fastest feedback loop you have. Rerun it after every ingestion change.
//
// Two sets:
//   golden.json  – used while developing (the thesaurus was tuned looking at its misses)
//   holdout.json – written separately, never used for tuning → the honest number
//
// Metrics
//   Hit@k – share of questions where a correct *binding* passage (regulation/statute)
//           is in the top k. Hit@8 ≈ "will the LLM see the actual rule?"
//   MRR   – mean of 1/rank of the first correct passage (rewards ranking it first).
import { readFileSync, writeFileSync } from "node:fs";
import { SearchEngine, loadIndex, DEFAULT_CONFIG, type SearchConfig } from "../src/search.ts";

interface Golden {
  q: string;
  expect: string[];
}
const sets: Record<string, Golden[]> = {
  golden: JSON.parse(readFileSync("eval/golden.json", "utf8")),
  holdout: JSON.parse(readFileSync("eval/holdout.json", "utf8")),
};
const engine = new SearchEngine(loadIndex());
const fast = process.argv.includes("--fast");

const CONFIGS: Record<string, SearchConfig> = {
  "1 bm25": { bm25: true, dense: false },
  "2 dense": { bm25: false, dense: true },
  "3 hybrid (RRF)": { bm25: true, dense: true },
  "4 + expansion": { bm25: true, dense: true, expand: true },
  "5 + weighted RRF": { bm25: true, dense: true, expand: true, bm25Weight: 0.5 },
  "6 + quota (deployed)": DEFAULT_CONFIG,
  ...(fast ? {} : { "7 + rerank": { ...DEFAULT_CONFIG, rerank: true } }),
};

type Row = { hit1: number; hit3: number; hit8: number; mrr: number; ms: number; misses: string[] };
const results: Record<string, Record<string, Row>> = {};

for (const [setName, qs] of Object.entries(sets)) {
  results[setName] = {};
  for (const [name, cfg] of Object.entries(CONFIGS)) {
    let hit1 = 0, hit3 = 0, hit8 = 0, mrr = 0, ms = 0;
    const misses: string[] = [];
    for (const g of qs) {
      const t = performance.now();
      const hits = await engine.search(g.q, { ...cfg, k: 8 });
      ms += performance.now() - t;
      const rank = hits.findIndex((h) => g.expect.includes(h.chunk.ref)) + 1; // 0 = miss
      if (rank === 1) hit1++;
      if (rank && rank <= 3) hit3++;
      if (rank) hit8++, (mrr += 1 / rank);
      else misses.push(`${g.q}  → got ${hits.slice(0, 3).map((h) => h.chunk.ref).join(", ")}`);
    }
    const n = qs.length;
    results[setName][name] = { hit1: hit1 / n, hit3: hit3 / n, hit8: hit8 / n, mrr: mrr / n, ms: ms / n, misses };
    process.stdout.write(".");
  }
}

const p = (x: number) => `${(x * 100).toFixed(0)}%`.padStart(5);
for (const [setName, rows] of Object.entries(results)) {
  console.log(`\n\n${setName.toUpperCase()} (${sets[setName].length} questions, ${engine.chunks.length} chunks)`);
  console.log("config                 Hit@1  Hit@3  Hit@8   MRR   ms/query");
  for (const [name, r] of Object.entries(rows)) console.log(`${name.padEnd(22)} ${p(r.hit1)}  ${p(r.hit3)}  ${p(r.hit8)}  ${r.mrr.toFixed(3)}  ${r.ms.toFixed(0).padStart(6)}`);
}
const best = "6 + quota (deployed)";
for (const [setName, rows] of Object.entries(results)) {
  if (!rows[best].misses.length) continue;
  console.log(`\n${setName} misses for "${best}":`);
  for (const x of rows[best].misses) console.log("  - " + x);
}
writeFileSync("eval/results.json", JSON.stringify({ at: new Date().toISOString(), results }, null, 2));
