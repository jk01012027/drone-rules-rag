// Re-grade a variant's SAVED answers with the current judge, in place — no regeneration.
// Needed whenever the judge changes, so two variants are always compared under the same
// grader ("apples to apples"). Only rows whose meta.judge_version differs are re-graded.
//
//   node eval/answers/regrade.ts baseline
//
// Refuses to run unless the harness fingerprint matches the one a human approved via
// `run-eval.mjs --approve-harness` (same algorithm as the runner's gate).
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { SearchEngine, loadIndex, DEFAULT_CONFIG } from "../../src/search.ts";
import { JUDGE_VERSION, gradeCase, loadCases, type RunResult } from "./app.ts";

const FLOW = ".claude/hillclimb/answer-quality";
const variant = process.argv[2] ?? "baseline";
const vdir = join(FLOW, variant);

// ---- harness gate (mirrors checkHarness in run-eval.mjs)
const st = JSON.parse(readFileSync(join(FLOW, "_state.json"), "utf8"));
const self = resolve("eval/answers/run-eval.mjs");
const lockfiles = [...new Set([dirname(self), process.cwd()].flatMap((d) => ["package-lock.json", "bun.lock", "bun.lockb", "yarn.lock", "pnpm-lock.yaml"].map((f) => join(d, f))))].filter((f) => existsSync(f));
const paths = [...new Set([self, ...lockfiles, ...(st.harness_paths ?? []).map((p: string) => resolve(p))])].sort();
const h = createHash("sha256");
for (const p of paths) {
  if (!existsSync(p)) continue;
  h.update(relative(process.cwd(), p)).update("\0").update(readFileSync(p)).update("\0");
}
const sha = h.digest("hex");
if (st.harness_sha !== sha) {
  console.error(`refusing to regrade: harness changed since it was approved (approved ${String(st.harness_sha).slice(0, 12)}, now ${sha.slice(0, 12)}).`);
  console.error("Have a human run run-eval.mjs once with --approve-harness first.");
  process.exit(2);
}

// ---- regrade
const resultsPath = join(vdir, "results.jsonl");
const rows = readFileSync(resultsPath, "utf8").trim().split("\n").map((l) => JSON.parse(l));
const backup = join(vdir, `results.before-judge-v${JUDGE_VERSION}.jsonl`);
if (!existsSync(backup)) copyFileSync(resultsPath, backup);

const cases = new Map(loadCases().map((c) => [c.id, c]));
const engine = new SearchEngine(loadIndex());
const todo = rows.filter((r) => r.meta?.judge_version !== JUDGE_VERSION);
console.log(`${variant}: ${todo.length} of ${rows.length} rows to re-grade with judge v${JUDGE_VERSION} (backup: ${backup})`);

let n = 0;
for (const row of todo) {
  const c = cases.get(row.prompt_id);
  if (!c) throw new Error(`unknown case ${row.prompt_id}`);
  const tracePath = join(vdir, "traces", `${row.prompt_id}_rep${row.rep}.json`);
  const full = JSON.parse(readFileSync(tracePath, "utf8")) as { role: string; name?: string; content: string }[];
  const j = full.findIndex((t) => t.role === "tool_call" && t.name?.startsWith("judge"));
  const app = j >= 0 ? full.slice(0, j) : full; // keep app steps (incl. v3's scope check), drop the old judge exchange
  // Retrieval is deterministic, so these are the same passages the answer was written from.
  const chunks = (await engine.search(c.prompt, DEFAULT_CONFIG)).map((x) => ({ ...x.chunk, sourceTitle: x.chunk.sourceTitle }));
  const numbered = app.find((t) => t.role === "user")?.content ?? "";
  if (numbered && !chunks.every((ch, i) => numbered.includes(`[${i + 1}] ${ch.ref}`))) throw new Error(`${row.prompt_id}: retrieval differs from the saved prompt — cannot regrade safely`);
  const run: RunResult = {
    output: app.find((t) => t.role === "assistant")?.content ?? "",
    transcript: app, model: row.model, usage: row.usage, stop_reason: row.stop_reason, chunks, tok_per_s: row.tok_per_s,
  };
  const g = await gradeCase(c, run);
  Object.assign(row, {
    grade: g.grade, explanation: g.explanation, judge_model: g.judge_model, judge_usage: g.judge_usage, judge_s: run.judge_s,
    meta: { ...c.meta, ...g.meta, regraded: true },
  });
  writeFileSync(tracePath, JSON.stringify(run.transcript, null, 2));
  writeFileSync(resultsPath, rows.map((r) => JSON.stringify(r)).join("\n") + "\n"); // rewrite after every row: crash-safe
  console.log(`  ${row.prompt_id} ${++n}/${todo.length}  ${Object.entries(g.grade).map(([k, v]) => `${k}=${Number(v).toFixed(2)}`).join(" ")}`);
}
console.log("done");
