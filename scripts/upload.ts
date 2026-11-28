// Load data/index.json into Supabase Postgres via the token-protected ingest_chunks RPC.
//
//   node --env-file=.env scripts/upload.ts
//
// Needs SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY and INGEST_TOKEN in .env.
// Batches keep each request small; the RPC upserts, so re-running is safe (idempotent).
import { readFileSync } from "node:fs";
import { indexText } from "../src/chunk.ts";

const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, INGEST_TOKEN } = process.env;
if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY || !INGEST_TOKEN) throw new Error("set SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, INGEST_TOKEN in .env");

const { chunks } = JSON.parse(readFileSync("data/index.json", "utf8"));
const BATCH = 40;
let total = 0;
for (let i = 0; i < chunks.length; i += BATCH) {
  const rows = chunks.slice(i, i + BATCH).map((c: any) => ({ ...c, embedding: `[${c.embedding.join(",")}]` }));
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/ingest_chunks`, {
    method: "POST",
    headers: { apikey: SUPABASE_PUBLISHABLE_KEY, "Content-Type": "application/json" },
    // First batch replaces the table so deleted/renamed chunks don't linger.
    body: JSON.stringify({ p_token: INGEST_TOKEN, p_rows: rows, p_replace: i === 0 }),
  });
  if (!res.ok) throw new Error(`batch ${i}: HTTP ${res.status} ${await res.text()}`);
  total += Number(await res.json());
  process.stdout.write(`\rupserted ${total}/${chunks.length}`);
}
console.log("\ndone");
void indexText; // (fts text is computed by Postgres from header/context/body)
