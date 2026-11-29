// Re-SCORE saved answers from the judge verdicts already stored in their traces — no new
// judge calls. Use when only the deterministic scoring/rubric rules change (judge v3's
// canonical-decline rule), so every variant gets the identical rule in seconds.
//
//   node eval/answers/rescore.ts --dry-run baseline v1 v2 v3   # show what would change
//   node eval/answers/rescore.ts baseline v1 v2 v3             # write (needs approved harness)
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { SearchEngine, loadIndex, DEFAULT_CONFIG } from "../../src/search.ts";
import { JUDGE_VERSION, loadCases, scoreVerdict, splitSentences } from "./app.ts";

const FLOW = ".claude/hillclimb/answer-quality";
const dry = process.argv.includes("--dry-run");
const variants = process.argv.slice(2).filter((a) => !a.startsWith("--"));
if (!variants.length) throw new Error("usage: node eval/answers/rescore.ts [--dry-run] <variant>...");

// ---- harness gate for writes (mirrors checkHarness in run-eval.mjs)
if (!dry) {
  const st = JSON.parse(readFileSync(join(FLOW, "_state.json"), "utf8"));
  const self = resolve("eval/answers/run-eval.mjs");
  const lockfiles = [...new Set([dirname(self), process.cwd()].flatMap((d) => ["package-lock.json", "bun.lock", "bun.lockb", "yarn.lock", "pnpm-lock.yaml"].map((f) => join(d, f))))].filter((f) => existsSync(f));
  const paths = [...new Set([self, ...lockfiles, ...(st.harness_paths ?? []).map((p: string) => resolve(p))])].sort();
  const h = createHash("sha256");
  for (const p of paths) if (existsSync(p)) h.update(relative(process.cwd(), p)).update("\0").update(readFileSync(p)).update("\0");
  if (st.harness_sha !== h.digest("hex")) {
    console.error("refusing to write: harness changed since it was approved. Have a human run run-eval.mjs once with --approve-harness first (or use --dry-run).");
    process.exit(2);
  }
}

const cases = new Map(loadCases().map((c) => [c.id, c]));
const engine = new SearchEngine(loadIndex());
const chunkCache = new Map<string, Awaited<ReturnType<typeof engine.search>>>();

for (const v of variants) {
  const resultsPath = join(FLOW, v, "results.jsonl");
  const rows = readFileSync(resultsPath, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const changes: string[] = [];
  let rescored = 0;
  for (const row of rows) {
    const c = cases.get(row.prompt_id)!;
    const trace = JSON.parse(readFileSync(join(FLOW, v, "traces", `${row.prompt_id}_rep${row.rep}.json`), "utf8")) as { role: string; name?: string; content: string }[];
    const ji = trace.findIndex((t) => t.role === "tool_call" && t.name?.startsWith("judge"));
    if (ji < 0) continue; // empty answer: nothing was judged
    const answer = trace.slice(0, ji).filter((t) => t.role === "assistant").at(-1)?.content ?? "";
    const verdicts = JSON.parse(trace[ji + 1].content).sentences;
    const sentences = splitSentences(answer);
    if (verdicts.length !== sentences.length) throw new Error(`${v}/${row.prompt_id} rep${row.rep}: ${verdicts.length} verdicts vs ${sentences.length} sentences`);
    if (!chunkCache.has(c.prompt)) chunkCache.set(c.prompt, await engine.search(c.prompt, DEFAULT_CONFIG));
    const chunks = chunkCache.get(c.prompt)!.map((x) => ({ ...x.chunk, sourceTitle: x.chunk.sourceTitle }));
    const s = scoreVerdict(c, chunks, sentences, verdicts);
    const diff = Object.keys(s.grade).filter((m) => Math.abs((s.grade as Record<string, number>)[m] - row.grade[m]) > 1e-9);
    if (diff.length) changes.push(`${row.prompt_id} rep${row.rep}: ${diff.map((m) => `${m} ${Number(row.grade[m]).toFixed(2)}→${(s.grade as Record<string, number>)[m].toFixed(2)}`).join(", ")}`);
    const sampled = row.meta?.judge_sampled_retry;
    Object.assign(row, { grade: s.grade, explanation: s.explanation, meta: { ...c.meta, ...s.meta, ...(sampled ? { judge_sampled_retry: true } : {}), rescored_from_stored_verdicts: true } });
    rescored++;
  }
  console.log(`${v}: ${rescored} answers re-scored with judge v${JUDGE_VERSION} rules, ${changes.length} grade changes${dry ? " (dry run, nothing written)" : ""}`);
  for (const ch of changes) console.log(`   ${ch}`);
  if (!dry) {
    const backup = join(FLOW, v, `results.before-judge-v${JUDGE_VERSION}.jsonl`);
    if (!existsSync(backup)) copyFileSync(resultsPath, backup);
    writeFileSync(resultsPath, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  }
}
