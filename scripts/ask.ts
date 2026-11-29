// Local end-to-end RAG from the terminal (no cloud needed):
//
//   node --env-file=.env scripts/ask.ts "Can I fly at night?"
//   node --env-file=.env scripts/ask.ts --retrieve-only "Can I fly at night?"
//   node scripts/ask.ts --local "Can I fly at night?"      # free local model via Ollama
//
// Uses the same search config as production (src/search.ts DEFAULT_CONFIG) and the same
// prompt (supabase/functions/_shared/prompt.ts). Generation needs ANTHROPIC_API_KEY
// (or an `ant auth login` profile); without one it prints retrieval results only.
// --local uses any OpenAI-compatible endpoint instead (default: Ollama on localhost,
// model "drone-qwen"); see src/generate-openai.ts for DeepSeek / OpenRouter / vLLM.
// Both paths run the shipped v3 pipeline: a separate scope check first; out-of-scope
// questions get a fixed template decline instead of an answer (--no-scope-check skips it).
import Anthropic from "@anthropic-ai/sdk";
import { SearchEngine, loadIndex, DEFAULT_CONFIG } from "../src/search.ts";
import { SYSTEM_PROMPT, buildUserContent, claudeScopeCheck, scopeDecline } from "../supabase/functions/_shared/prompt.ts";
import { buildMessages, configFromEnv, generate, scopeCheckOpenAI, validateCitations } from "../src/generate-openai.ts";

const args = process.argv.slice(2);
const retrieveOnly = args.includes("--retrieve-only");
const local = args.includes("--local");
const skipScope = args.includes("--no-scope-check");

/** Print the scope verdict; exits with the template decline when out of scope. */
function handleScope(sc: { in_scope: boolean; governed_by: string; topic: string; where_to_look: string; scope_s: number }) {
  console.log(`\nScope check (${sc.scope_s.toFixed(1)} s): rules set by ${sc.governed_by} → ${sc.in_scope ? "in scope" : "OUT of scope"}`);
  if (!sc.in_scope) {
    console.log(`\nAnswer:\n\n${scopeDecline(sc.topic, sc.where_to_look)}\n`);
    process.exit(0);
  }
}
const question = args.filter((a) => !a.startsWith("--")).join(" ");
if (!question) throw new Error('usage: node scripts/ask.ts "your question"');

const engine = new SearchEngine(loadIndex());
const hits = await engine.search(question, DEFAULT_CONFIG);

console.log(`\nRetrieved (keyword rank / vector rank → fused):`);
hits.forEach((h, i) =>
  console.log(`  [${i + 1}] ${h.chunk.ref.padEnd(22)} kw:${String(h.ranks.bm25 ?? "-").padStart(2)} vec:${String(h.ranks.dense ?? "-").padStart(2)}  ${h.chunk.heading.slice(0, 60)}`),
);
if (retrieveOnly) process.exit(0);

const chunks = hits.map((h) => ({ ...h.chunk, sourceTitle: h.chunk.sourceTitle }));

if (local) {
  // ---- open-model path: prompted citations, validated afterwards
  const cfg = configFromEnv();
  if (!skipScope) handleScope(await scopeCheckOpenAI(cfg, question, chunks));
  console.log(`\nAnswer (${cfg.model} @ ${cfg.baseUrl}):\n`);
  const t0 = Date.now();
  let first = 0;
  const { text, usage } = await generate(cfg, buildMessages(question, chunks), (t) => {
    first ||= Date.now();
    process.stdout.write(t);
  });
  const v = validateCitations(text, chunks.length);
  const list = v.cited.map((n) => `  [${n}] ${chunks[n - 1].ref} ${chunks[n - 1].heading}`).join("\n");
  console.log(`\n\nSources cited:\n${list || "  (none)"}`);
  if (v.invalid.length) console.log(`  ⚠ invented citation numbers: ${v.invalid.join(", ")}`);
  if (v.uncited) console.log("  ⚠ no citations: fine if the model said it couldn't find the answer, otherwise treat the answer as ungrounded");
  const secs = (Date.now() - t0) / 1000;
  console.log(`\n(${usage.prompt_tokens ?? "?"} in / ${usage.completion_tokens ?? "?"} out tokens · first token ${((first - t0) / 1000).toFixed(1)} s · total ${secs.toFixed(1)} s · ${usage.completion_tokens ? (usage.completion_tokens / ((Date.now() - first) / 1000)).toFixed(1) : "?"} tok/s · cost $0)`);
  process.exit(0);
}

let client: Anthropic;
try {
  client = new Anthropic();
} catch {
  console.log("\n(no Anthropic credentials found — set ANTHROPIC_API_KEY in .env to generate answers)");
  process.exit(0);
}

// Note: the eval validated the scope check on the local model, not on Claude.
if (!skipScope) handleScope(await claudeScopeCheck(client, "claude-opus-5-5", question, chunks));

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
// Native citations point at a search result by index, so [n] matches the list above.
const cited = new Set<number>();
for await (const ev of stream) {
  if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") process.stdout.write(ev.delta.text);
  if (ev.type === "content_block_delta" && ev.delta.type === "citations_delta" && ev.delta.citation.type === "search_result_location") {
    const n = ev.delta.citation.search_result_index + 1;
    cited.add(n);
    process.stdout.write(` [${n}]`);
  }
}
const final = await stream.finalMessage();
const list = [...cited].sort((a, b) => a - b).map((n) => `  [${n}] ${chunks[n - 1].ref} ${chunks[n - 1].heading}`);
console.log(`\n\nSources cited:\n${list.join("\n")}`);
console.log(`\n(${final.usage.input_tokens} in / ${final.usage.output_tokens} out tokens, stop: ${final.stop_reason})`);
