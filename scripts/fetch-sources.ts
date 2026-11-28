// Step 1 of the pipeline: download the raw source documents.
//
// Every source here is a U.S. federal government work (public domain), which is
// why this niche is safe to build a public demo on. Raw files are kept as-is in
// data/raw so ingestion is reproducible and re-runnable without hitting the network.
import { mkdir, writeFile } from "node:fs/promises";
import { SOURCES } from "../src/sources.ts";

await mkdir("data/raw", { recursive: true });

for (const src of SOURCES) {
  process.stdout.write(`fetching ${src.id} ... `);
  // eCFR refuses uncompressed responses; Node's fetch negotiates gzip automatically.
  const res = await fetch(src.url, { headers: { "User-Agent": "drone-rules-rag-demo/1.0" } });
  if (!res.ok) throw new Error(`${src.id}: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  await writeFile(`data/raw/${src.file}`, buf);
  console.log(`${(buf.length / 1024).toFixed(0)} KB`);
}
console.log("done -> data/raw/");
