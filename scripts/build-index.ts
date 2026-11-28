// Build the search index: parse -> chunk -> (optional context) -> embed -> data/index.json
//
//   node scripts/build-index.ts
//
// data/index.json is the single artifact that both local search (src/search.ts) and
// the Supabase upload (scripts/upload.ts) consume.
import { readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { SOURCES, ECFR_DATE } from "../src/sources.ts";
import { parseSource } from "../src/parsers.ts";
import { chunkSections, indexText, type Chunk } from "../src/chunk.ts";
import { embed, countTokens, EMBED_MODEL, EMBED_DIMS } from "../src/embed.ts";

const t0 = Date.now();
const sections = (await Promise.all(SOURCES.map(parseSource))).flat();
console.log(`parsed ${sections.length} sections from ${SOURCES.length} sources`);

const chunks = await chunkSections(sections);

// If scripts/contextualize.ts has been run, merge its LLM-written context in.
if (existsSync("data/contexts.json")) {
  const contexts: Record<string, string> = JSON.parse(await readFile("data/contexts.json", "utf8"));
  let n = 0;
  for (const c of chunks) if (contexts[c.id]) (c.context = contexts[c.id]), n++;
  console.log(`merged LLM context into ${n}/${chunks.length} chunks`);
}

// Stats you should always look at before trusting an index.
const tokenCounts = await Promise.all(chunks.map((c) => countTokens(indexText(c))));
const bySource = Object.groupBy(chunks, (c) => c.sourceId);
console.log(`chunks: ${chunks.length}  tokens/chunk: min ${Math.min(...tokenCounts)}, median ${tokenCounts.toSorted((a, b) => a - b)[tokenCounts.length >> 1]}, max ${Math.max(...tokenCounts)}`);
for (const [id, cs] of Object.entries(bySource)) console.log(`  ${id.padEnd(12)} ${cs!.length} chunks`);
const over = tokenCounts.filter((t) => t > 512).length;
if (over) console.warn(`WARNING: ${over} chunks exceed 512 tokens and will be truncated by the embedder`);

// Embed in batches (CPU, ~1-2 min for a few hundred chunks).
const BATCH = 16;
for (let i = 0; i < chunks.length; i += BATCH) {
  const batch = chunks.slice(i, i + BATCH);
  const vecs = await embed(batch.map(indexText));
  batch.forEach((c, j) => (c.embedding = vecs[j].map((x) => Math.round(x * 1e6) / 1e6)));
  process.stdout.write(`\rembedded ${Math.min(i + BATCH, chunks.length)}/${chunks.length}`);
}
console.log();

const out = {
  meta: { builtAt: new Date().toISOString(), ecfrDate: ECFR_DATE, embedModel: EMBED_MODEL, dims: EMBED_DIMS, count: chunks.length },
  chunks: chunks satisfies Chunk[],
};
await writeFile("data/index.json", JSON.stringify(out));
console.log(`wrote data/index.json in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
