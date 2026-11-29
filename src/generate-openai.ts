// Generation with ANY OpenAI-compatible chat endpoint — the lingua franca of open models.
//
//   Ollama (local, free) ........ http://localhost:11434/v1      model e.g. drone-qwen
//   vLLM / SGLang (your GPUs) ... http://<server>:8000/v1        model deepseek-ai/DeepSeek-V4-Pro
//   OpenRouter .................. https://openrouter.ai/api/v1   model deepseek/deepseek-v4-pro
//   Hugging Face router ......... https://router.huggingface.co/v1
//
// The big difference from the Claude path: open models have no *native* citation
// feature. So we number the passages, ask the model to write "[n]" after each claim,
// and then VALIDATE the citations ourselves (does [n] exist? did it cite anything?).
// That's "prompted citations" — cheaper and portable, but weaker: a model can cite the
// wrong passage and we can only catch out-of-range numbers, not wrong-but-valid ones.
import { buildChatMessages, buildScopeMessages, isInScope, SCOPE_SCHEMA, type RetrievedChunk } from "../supabase/functions/_shared/prompt.ts";

export interface OpenAICompatConfig {
  baseUrl: string;
  model: string;
  apiKey?: string;
  // Reasoning models (Qwen3, DeepSeek) "think" before answering. On a CPU that can
  // take minutes, so for simple extraction we turn it off ("none"); unset = server default.
  reasoningEffort?: string;
}

export function configFromEnv(): OpenAICompatConfig {
  return {
    baseUrl: (process.env.OPENAI_COMPAT_BASE_URL ?? "http://localhost:11434/v1").replace(/\/$/, ""),
    model: process.env.OPENAI_COMPAT_MODEL ?? "drone-qwen",
    apiKey: process.env.OPENAI_COMPAT_API_KEY,
    reasoningEffort: process.env.OPENAI_COMPAT_REASONING_EFFORT ?? (process.env.OPENAI_COMPAT_BASE_URL ? undefined : "none"),
  };
}

// The prompt lives in supabase/functions/_shared/prompt.ts so the CLI, the Edge Function
// and the browser's local mode all send byte-identical prompts.
export const buildMessages = buildChatMessages;

/**
 * Streams the answer; calls onToken for each visible text delta. Returns the full text,
 * token usage, the model that actually served it, and why it stopped ("length" = cut
 * off by max_tokens). `extra` adds request fields (e.g. temperature, seed,
 * response_format for structured JSON) — used by the eval's judge.
 */
export async function generate(
  cfg: OpenAICompatConfig,
  messages: { role: string; content: string }[],
  onToken: (t: string) => void,
  extra: Record<string, unknown> = {},
) {
  const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}) },
    body: JSON.stringify({
      model: cfg.model,
      messages,
      stream: true,
      max_tokens: 1500,
      stream_options: { include_usage: true },
      ...(cfg.reasoningEffort ? { reasoning_effort: cfg.reasoningEffort } : {}),
      ...extra,
    }),
  });
  if (!res.ok || !res.body) throw new Error(`${cfg.baseUrl}: HTTP ${res.status} ${await res.text()}`);

  let text = "";
  let usage: { prompt_tokens?: number; completion_tokens?: number } = {};
  let model: string | undefined;
  let finishReason: string | undefined;
  let inThink = false; // some open models emit <think>…</think> reasoning inline; hide it
  let buf = "";
  const decoder = new TextDecoder();
  for await (const part of res.body as AsyncIterable<Uint8Array>) {
    buf += decoder.decode(part, { stream: true });
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") continue;
      const json = JSON.parse(data);
      if (json.usage) usage = json.usage;
      model ??= json.model;
      finishReason = json.choices?.[0]?.finish_reason ?? finishReason;
      let delta: string = json.choices?.[0]?.delta?.content ?? "";
      if (!delta) continue;
      if (delta.includes("<think>")) (inThink = true), (delta = delta.split("<think>")[0]);
      if (inThink) {
        if (!delta.includes("</think>")) continue;
        inThink = false;
        delta = delta.split("</think>").pop()!;
      }
      text += delta;
      onToken(delta);
    }
  }
  return { text, usage, model, finishReason };
}

/** Check prompted citations: which passages were cited, and which numbers were invented. */
export function validateCitations(text: string, nSources: number) {
  const nums = [...text.matchAll(/\[(\d+(?:\s*,\s*\d+)*)\]/g)].flatMap((m) => m[1].split(",").map((x) => Number(x.trim())));
  const cited = [...new Set(nums.filter((n) => n >= 1 && n <= nSources))].sort((a, b) => a - b);
  const invalid = [...new Set(nums.filter((n) => n < 1 || n > nSources))];
  return { cited, invalid, uncited: nums.length === 0 };
}

/**
 * v3 step 1 (shipped): classify scope with one short structured call — thinking off,
 * greedy, max 300 tokens. The final decision is computed in code (isInScope): in scope
 * only if the model said so AND named the FAA as the rule-maker. Used by the eval
 * (eval/answers/app.ts), the CLI (--local) and mirrored by the website's local mode.
 */
export async function scopeCheckOpenAI(cfg: OpenAICompatConfig, question: string, chunks: RetrievedChunk[]) {
  const messages = buildScopeMessages(question, chunks);
  const t0 = Date.now();
  const r = await generate({ ...cfg, reasoningEffort: "none" }, messages, () => {}, {
    temperature: 0,
    seed: 7,
    max_tokens: 300,
    response_format: { type: "json_schema", json_schema: { name: "scope", schema: SCOPE_SCHEMA, strict: true } },
  });
  const v = JSON.parse(r.text) as { governed_by: string; in_scope: boolean; topic: string; where_to_look: string };
  return { ...v, model_in_scope: v.in_scope, in_scope: isInScope(v), messages, raw: r.text, usage: r.usage, model: r.model, scope_s: (Date.now() - t0) / 1000 };
}
