// Pilot: run a handful of real cases through the same runCase/gradeCase the runner uses,
// write them in the runner's row format to a separate flow dir, and build a report for
// human review before the full run.
//
//   node eval/answers/pilot.ts g02 g04 h01 o01
//   node eval/answers/pilot.ts --regrade         # re-grade the saved pilot answers (no regeneration)
import { mkdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { loadCases, runCase, gradeCase, perfFrom, type RunResult } from "./app.ts";
import { SearchEngine, loadIndex, DEFAULT_CONFIG } from "../../src/search.ts";

const FLOW = ".claude/hillclimb/answer-quality-pilot";
const regrade = process.argv.includes("--regrade");
const saved = regrade ? readFileSync(`${FLOW}/baseline/results.jsonl`, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
const ids = regrade ? saved.map((r) => r.prompt_id) : process.argv.slice(2);
const savedTrace = (id: string) => (regrade ? JSON.parse(readFileSync(`${FLOW}/baseline/traces/${id}_rep0.json`, "utf8")) : null);
const traces = Object.fromEntries(ids.map((id) => [id, savedTrace(id)]));
const engine = regrade ? new SearchEngine(loadIndex()) : null;
const cases = loadCases().filter((c) => ids.includes(c.id));
if (!cases.length) throw new Error("usage: node eval/answers/pilot.ts <case ids>");

rmSync(FLOW, { recursive: true, force: true });
mkdirSync(`${FLOW}/baseline/traces`, { recursive: true });
const state = JSON.parse(readFileSync(".claude/hillclimb/answer-quality/_state.json", "utf8"));
writeFileSync(`${FLOW}/_state.json`, JSON.stringify({ metrics: state.metrics, perf_fields: state.perf_fields }, null, 2));

for (const c of cases) {
  const t0 = Date.now();
  let run: RunResult, latency_s: number;
  if (regrade) {
    // Same answer text as before; retrieval is deterministic, so the passages match too.
    const old = saved.find((r) => r.prompt_id === c.id);
    const tr = traces[c.id].filter((t: { role: string }) => !t.role.startsWith("tool_"));
    const chunks = (await engine!.search(c.prompt, DEFAULT_CONFIG)).map((h) => ({ ...h.chunk, sourceTitle: h.chunk.sourceTitle }));
    run = { output: tr.find((t: { role: string }) => t.role === "assistant").content, transcript: tr, model: old.model, usage: old.usage, stop_reason: old.stop_reason, chunks, tok_per_s: old.tok_per_s };
    latency_s = old.latency_s;
  } else {
    run = await runCase(c, { model: "drone-qwen" });
    latency_s = (Date.now() - t0) / 1000;
  }
  const g = await gradeCase(c, run);
  const row = {
    prompt_id: c.id, rep: 0, prompt: c.prompt, tags: c.tags, meta: { ...c.meta, ...g.meta },
    model: run.model, usage: run.usage, stop_reason: run.stop_reason, status: run.stop_reason === "max_tokens" ? "truncated" : "ok",
    judge_model: g.judge_model, judge_usage: g.judge_usage, latency_s, ...perfFrom(run), grade: g.grade, explanation: g.explanation,
  };
  writeFileSync(`${FLOW}/baseline/results.jsonl`, JSON.stringify(row) + "\n", { flag: "a" });
  writeFileSync(`${FLOW}/baseline/traces/${c.id}_rep0.json`, JSON.stringify(run.transcript, null, 2));
  const gs = Object.entries(g.grade).map(([k, v]) => `${k}=${Number(v).toFixed(2)}`).join(" ");
  console.log(`${c.id} ${latency_s.toFixed(1)}s+${run.judge_s?.toFixed(0) ?? "-"}s judge  ${gs}\n   Q: ${c.prompt}\n   faithful: ${g.explanation.faithful}\n   behavior: ${g.explanation.right_behavior}`);
}
