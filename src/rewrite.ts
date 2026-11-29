// Calls the local (or any OpenAI-compatible) model for LLM-assisted retrieval.
// Prompts live in supabase/functions/_shared/rewrite.ts; see there for the why.
// All calls are greedy (temperature 0, fixed seed) with thinking off, so results repeat.
import { generate, type OpenAICompatConfig } from "./generate-openai.ts";
import { buildDocQuestionMessages, buildHydeMessages, buildRewriteMessages, DOC_QUESTIONS_SCHEMA, REWRITE_SCHEMA } from "../supabase/functions/_shared/rewrite.ts";

const GREEDY = { temperature: 0, seed: 7 };
const json = (name: string, schema: object) => ({ response_format: { type: "json_schema", json_schema: { name, schema, strict: true } } });

export async function rewriteQueries(cfg: OpenAICompatConfig, question: string): Promise<string[]> {
  const r = await generate({ ...cfg, reasoningEffort: "none" }, buildRewriteMessages(question), () => {}, { ...GREEDY, max_tokens: 200, ...json("queries", REWRITE_SCHEMA) });
  return (JSON.parse(r.text).queries as string[]).map((q) => q.trim()).filter(Boolean).slice(0, 4);
}

export async function hydePassage(cfg: OpenAICompatConfig, question: string): Promise<string> {
  const r = await generate({ ...cfg, reasoningEffort: "none" }, buildHydeMessages(question), () => {}, { ...GREEDY, max_tokens: 250 });
  return r.text.trim();
}

export async function docQuestions(cfg: OpenAICompatConfig, passage: string): Promise<string[]> {
  const r = await generate({ ...cfg, reasoningEffort: "none" }, buildDocQuestionMessages(passage), () => {}, { ...GREEDY, max_tokens: 300, ...json("questions", DOC_QUESTIONS_SCHEMA) });
  return (JSON.parse(r.text).questions as string[]).map((q) => q.trim()).filter(Boolean).slice(0, 5);
}
