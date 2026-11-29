// doc2query: have the local model write the everyday questions each passage answers,
// so they can be indexed with the passage (see supabase/functions/_shared/rewrite.ts).
// One-time, offline, $0 with Ollama. Resumable: re-run to finish an interrupted job.
//
//   node --env-file-if-exists=.env scripts/doc2query.ts     # writes data/doc-questions.json
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { loadIndex } from "../src/search.ts";
import { configFromEnv } from "../src/generate-openai.ts";
import { docQuestions } from "../src/rewrite.ts";

const OUT = "data/doc-questions.json";
const cfg = configFromEnv();
const out: Record<string, string[]> = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : {};
const todo = loadIndex().filter((c) => !out[c.id]);
console.log(`${todo.length} chunks to process with ${cfg.model} at ${cfg.baseUrl}`);

const t0 = Date.now();
let done = 0;
for (const c of todo) {
  try {
    out[c.id] = await docQuestions(cfg, `${c.header}\n\n${c.body}`);
  } catch (e) {
    console.error(`\n${c.id}: ${(e as Error).message}`); // leave it for the next run
  }
  if (++done % 10 === 0 || done === todo.length) {
    writeFileSync(OUT, JSON.stringify(out, null, 1));
    const per = (Date.now() - t0) / 1000 / done;
    process.stdout.write(`\r${done}/${todo.length} (${per.toFixed(1)} s/chunk, ~${((todo.length - done) * per / 60).toFixed(0)} min left)   `);
  }
}
writeFileSync(OUT, JSON.stringify(out, null, 1));
console.log(`\nwrote ${OUT}: ${Object.keys(out).length} chunks`);
