// Local end-to-end RAG from the terminal (no cloud needed):
//
//   node --env-file=.env scripts/ask.ts "Can I fly at night?"
//   node --env-file=.env scripts/ask.ts --retrieve-only "Can I fly at night?"
//
// Uses the same search config as production (src/search.ts DEFAULT_CONFIG) and the same
// prompt (supabase/functions/_shared/prompt.ts). Generation needs ANTHROPIC_API_KEY
// (or an `ant auth login` profile); without one it prints retrieval results only.
import Anthropic from "@anthropic-ai/sdk";
import { SearchEngine, loadIndex, DEFAULT_CONFIG } from "../src/search.ts";
import { SYSTEM_PROMPT, buildUserContent } from "../supabase/functions/_shared/prompt.ts";

const args = process.argv.slice(2);
const retrieveOnly = args.includes("--retrieve-only");
const question = args.filter((a) => !a.startsWith("--")).join(" ");
if (!question) throw new Error('usage: node scripts/ask.ts "your question"');

const engine = new SearchEngine(loadIndex());
const hits = await engine.search(question, DEFAULT_CONFIG);

console.log(`\nRetrieved (keyword rank / vector rank → fused):`);
hits.forEach((h, i) =>
  console.log(`  [${i + 1}] ${h.chunk.ref.padEnd(22)} kw:${String(h.ranks.bm25 ?? "-").padStart(2)} vec:${String(h.ranks.dense ?? "-").padStart(2)}  ${h.chunk.heading.slice(0, 60)}`),
);
if (retrieveOnly) process.exit(0);

let client: Anthropic;
try {
  client = new Anthropic();
} catch {
  console.log("\n(no Anthropic credentials found — set ANTHROPIC_API_KEY in .env to generate answers)");
  process.exit(0);
}

const chunks = hits.map((h) => ({ ...h.chunk, sourceTitle: h.chunk.sourceTitle }));
const stream = client.beta.messages.stream({
  model: "claude-opus-5-5",
  max_tokens: 8000,
  betas: ["server-side-fallback-2026-07-01"],
  fallbacks: "default",
  output_config: { effort: "medium" },
  system: SYSTEM_PROMPT,
  messages: [{ role: "user", content: buildUserContent(question, chunks) as unknown as Anthropic.Beta.BetaContentBlockParam[] }],
});

console.log("\nAnswer:\n");
const cited: string[] = [];
for await (const ev of stream) {
  if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") process.stdout.write(ev.delta.text);
  if (ev.type === "content_block_delta" && ev.delta.type === "citations_delta" && ev.delta.citation.type === "search_result_location") {
    const c = ev.delta.citation;
    if (!cited.includes(c.title ?? c.source)) cited.push(c.title ?? c.source);
    process.stdout.write(` [${cited.indexOf(c.title ?? c.source) + 1}]`);
  }
}
const final = await stream.finalMessage();
console.log(`\n\nSources:\n${cited.map((t, i) => `  [${i + 1}] ${t}`).join("\n")}`);
console.log(`\n(${final.usage.input_tokens} in / ${final.usage.output_tokens} out tokens, stop: ${final.stop_reason})`);
