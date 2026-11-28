// OPTIONAL: Anthropic-style "Contextual Retrieval" — have an LLM write 1-2 sentences
// that situate each chunk inside its whole document, and index that text too.
//
//   node --env-file=.env scripts/contextualize.ts          # writes data/contexts.json
//   node scripts/build-index.ts && node eval/retrieval.ts  # rebuild + measure the gain
//
// Why: a chunk like "(b) The remote pilot must ..." loses the document-level meaning.
// Our deterministic headers fix most of that for well-structured regulations; LLM
// context helps most on loosely structured prose (the Advisory Circular PDF).
//
// Cost control: the full document goes in a cached block (`cache_control`), so each
// of the ~360 calls pays full price only for the small chunk + short output; the
// document itself is read from cache at ~10% of the input price.
// Default model is claude-opus-5-5; set CONTEXT_MODEL=claude-haiku-5-5 to make this
// bulk job far cheaper (it's a simple summarisation task).
import Anthropic from "@anthropic-ai/sdk";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { SOURCES } from "../src/sources.ts";
import { parseSource } from "../src/parsers.ts";
import { chunkSections } from "../src/chunk.ts";

const MODEL = process.env.CONTEXT_MODEL ?? "claude-opus-5-5";
const CONCURRENCY = 4;
const client = new Anthropic();
const out: Record<string, string> = existsSync("data/contexts.json") ? JSON.parse(readFileSync("data/contexts.json", "utf8")) : {};

let done = 0, cacheRead = 0, inputTok = 0, outputTok = 0;
for (const src of SOURCES) {
  const sections = await parseSource(src);
  const docText = sections.map((s) => `${s.ref} ${s.heading}\n${s.paragraphs.join("\n")}`).join("\n\n");
  const todo = (await chunkSections(sections)).filter((c) => !out[c.id]); // resumable
  console.log(`${src.id}: ${todo.length} chunks to contextualise`);

  const worker = async () => {
    for (let c = todo.shift(); c; c = todo.shift()) {
      const res = await client.messages.create({
        model: MODEL,
        max_tokens: 300,
        output_config: { effort: "low" },
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: `<document title="${src.title}">\n${docText}\n</document>`, cache_control: { type: "ephemeral" } },
              {
                type: "text",
                text: `Here is a chunk from the document above:\n<chunk>\n${c.header}\n${c.body}\n</chunk>\nWrite one or two sentences that situate this chunk within the overall document, to improve search retrieval of the chunk. Mention who it applies to and the topic in plain words a drone pilot would search for. Reply with only those sentences.`,
              },
            ],
          },
        ],
      });
      const text = res.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join(" ").trim();
      if (text) out[c.id] = text;
      cacheRead += res.usage.cache_read_input_tokens ?? 0;
      inputTok += res.usage.input_tokens;
      outputTok += res.usage.output_tokens;
      if (++done % 10 === 0) {
        writeFileSync("data/contexts.json", JSON.stringify(out, null, 1)); // checkpoint
        process.stdout.write(`\r${done} done (cache-read ${cacheRead} tok, uncached in ${inputTok}, out ${outputTok})`);
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
}
writeFileSync("data/contexts.json", JSON.stringify(out, null, 1));
console.log(`\nwrote data/contexts.json (${Object.keys(out).length} contexts). Now run: node scripts/build-index.ts`);
