// Supabase Edge Function: POST /functions/v1/ask  { "question": "...", "generate": true }
// Streams Server-Sent Events back to the browser:
//   event: sources   data: [{n, id, ref, heading, authority, url, kwRank, denseRank, score}]
//   event: scope     data: {"messages","schema"} (generate:false) or {"in_scope","governed_by","topic"} (Claude path)
//   event: prompt    data: {"messages": [...]}   (only with "generate": false — the browser
//                    then sends these OpenAI-format messages to a local model, e.g. Ollama)
//   event: text      data: {"block": 0, "text": "..."}         (answer tokens)
//   event: citation  data: {"block": 0, "citation": {...}}      (attached to a text block)
//   event: done      data: {"latencyMs": ..., "usage": {...}}
//   event: error     data: {"message": "..."}
//
// Pipeline per request:  rate-limit → expand query → embed (gte-small, in-process)
//   → hybrid_search (Postgres: FTS + pgvector + weighted RRF) → authority quota
//   → v3 scope check (out of scope → template decline) → Claude with search_result blocks
//   (native citations), streamed → log.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import Anthropic from "npm:@anthropic-ai/sdk@1.14.0";
import { expandQuery } from "../_shared/expand.ts";
import { SCOPE_SCHEMA, SYSTEM_PROMPT, buildChatMessages, buildScopeMessages, buildUserContent, claudeScopeCheck, scopeDecline, type RetrievedChunk } from "../_shared/prompt.ts";

const MODEL = "claude-opus-5-5";
const TOP_K = 8;
const BINDING_QUOTA = 3; // guarantee 3 regulation/statute chunks among the 8
const MAX_QUESTION_CHARS = 500;

// CORS: in production list only your real frontend origins.
const ALLOWED_ORIGINS = (Deno.env.get("ALLOWED_ORIGINS") ?? "*").split(",").map((s) => s.trim());

const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});
// Created once per worker (cold start), reused across requests. Runs gte-small locally
// inside the edge runtime: no embedding API, no per-call cost.
const embedder = new Supabase.ai.Session("gte-small");
const anthropicKey = Deno.env.get("ANTHROPIC_API_KEY");
const anthropic = anthropicKey ? new Anthropic({ apiKey: anthropicKey }) : null;

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("Origin") ?? "";
  const allow = ALLOWED_ORIGINS.includes("*") ? "*" : ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    Vary: "Origin",
  };
}

async function sha256(s: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

type Row = RetrievedChunk & { score: number; kw_rank: number | null; dense_rank: number | null; source_title: string };

function applyQuota(ranked: Row[], k: number, quota: number): Row[] {
  const keep = new Set(ranked.filter((r) => r.authority !== "guidance").slice(0, quota));
  for (const r of ranked) if (keep.size < k) keep.add(r);
  return ranked.filter((r) => keep.has(r));
}

Deno.serve(async (req) => {
  const cors = corsHeaders(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return Response.json({ error: "POST only" }, { status: 405, headers: cors });

  const t0 = Date.now();
  let question = "";
  let generate = true; // false = retrieval only; the client generates (local model)
  try {
    const body = await req.json();
    question = String(body.question ?? "").trim();
    generate = body.generate !== false;
  } catch {
    /* fallthrough */
  }
  if (!question || question.length > MAX_QUESTION_CHARS) {
    return Response.json({ error: `question must be 1-${MAX_QUESTION_CHARS} characters` }, { status: 400, headers: cors });
  }

  // ---- rate limit (salted hash of client IP; raw IPs are never stored)
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
  const ipHash = await sha256(`${ip}:${Deno.env.get("SUPABASE_URL")}`);
  const { data: allowed, error: rlErr } = await supabase.rpc("check_rate_limit", { p_ip_hash: ipHash });
  if (rlErr) console.error("rate limit check failed", rlErr);
  if (allowed === false) {
    return Response.json({ error: "Rate limit reached — please try again later." }, { status: 429, headers: cors });
  }

  // ---- retrieve
  const expanded = expandQuery(question);
  const embedding = (await embedder.run(expanded, { mean_pool: true, normalize: true })) as number[];
  const { data: rows, error: searchErr } = await supabase.rpc("hybrid_search", {
    query_text: expanded,
    query_embedding: JSON.stringify(embedding),
    // Return the whole fused pool (≤ 2×40), not a top-30: with bm25_weight 0.5 a
    // keyword-only hit scores below dense rank ~30, and the authority quota below needs
    // to see those regulation chunks to promote them. (Found by diffing prod vs local.)
    match_count: 80,
    bm25_weight: 0.5,
  });
  if (searchErr) {
    console.error(searchErr);
    return Response.json({ error: "search failed" }, { status: 500, headers: cors });
  }
  const hits = applyQuota((rows as Row[]) ?? [], TOP_K, BINDING_QUOTA);
  const chunks: RetrievedChunk[] = hits.map((r) => ({ ...r, sourceTitle: r.source_title }));

  // ---- stream the answer
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: unknown) => controller.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      let status = "ok";
      let usage: { input_tokens?: number; output_tokens?: number } = {};
      send(
        "sources",
        hits.map((h, i) => ({ n: i + 1, id: h.id, ref: h.ref, heading: h.heading, authority: h.authority, url: h.url, body: h.body, kwRank: h.kw_rank, denseRank: h.dense_rank, score: h.score })),
      );
      try {
        if (!generate) {
          // Client-side generation (v3 pipeline): hand over the scope-check prompt and the
          // answer prompt; the browser runs the scope check on its local model first.
          status = "client_generation";
          send("scope", { messages: buildScopeMessages(question, chunks), schema: SCOPE_SCHEMA });
          send("prompt", { messages: buildChatMessages(question, chunks) });
        } else if (!anthropic) {
          status = "no_llm_key";
          send("text", { block: 0, text: "Retrieval-only mode: the server has no ANTHROPIC_API_KEY configured yet, so here are the most relevant passages without a generated answer. Expand the sources below." });
        } else if (await (async () => {
          // v3 step 1: separate scope check. Out of scope → fixed template decline, no answer call.
          const sc = await claudeScopeCheck(anthropic, MODEL, question, chunks);
          send("scope", { in_scope: sc.in_scope, governed_by: sc.governed_by, topic: sc.topic, scope_s: sc.scope_s });
          if (sc.in_scope) return false;
          status = "declined_out_of_scope";
          usage = sc.usage ?? {};
          send("text", { block: 0, text: scopeDecline(sc.topic, sc.where_to_look) });
          return true;
        })()) {
          // declined above
        } else {
          // Beta endpoint only for server-side refusal fallbacks: if a safety classifier
          // declines, the API transparently retries on a fallback model in the same call.
          const s = anthropic.beta.messages.stream({
            model: MODEL,
            max_tokens: 8000, // hard per-request cost cap; answers are short
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
            output_config: { effort: "medium" },
            system: SYSTEM_PROMPT,
            // deno-lint-ignore no-explicit-any
            messages: [{ role: "user", content: buildUserContent(question, chunks) as any }],
          });
          let block = -1;
          for await (const ev of s) {
            if (ev.type === "content_block_start" && ev.content_block.type === "text") block++;
            else if (ev.type === "content_block_delta") {
              if (ev.delta.type === "text_delta") send("text", { block, text: ev.delta.text });
              else if (ev.delta.type === "citations_delta") send("citation", { block, citation: ev.delta.citation });
            }
          }
          const final = await s.finalMessage();
          usage = final.usage;
          if (final.stop_reason === "refusal") status = "refusal";
        }
      } catch (err) {
        status = "error";
        console.error(err);
        send("error", { message: err instanceof Anthropic.APIError ? `LLM error (${err.status})` : "unexpected error" });
      }
      const latencyMs = Date.now() - t0;
      const usedModel = generate && anthropic ? MODEL : null;
      send("done", { latencyMs, usage, model: usedModel });
      controller.close();
      // Observability: log after responding (doesn't add user-visible latency).
      await supabase.from("ask_log").insert({
        ip_hash: ipHash, question, retrieved: hits.map((h) => h.id), latency_ms: latencyMs,
        model: usedModel, input_tokens: usage.input_tokens ?? null, output_tokens: usage.output_tokens ?? null, status,
      });
    },
  });
  return new Response(stream, { headers: { ...cors, "Content-Type": "text/event-stream", "Cache-Control": "no-cache" } });
});
