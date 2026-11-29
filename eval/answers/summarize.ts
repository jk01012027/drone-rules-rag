// Summarize an answer-quality run: per-set means with 95% bootstrap confidence intervals,
// decline behavior as a confusion matrix, and latency. Recomputed from the raw rows.
//
//   node eval/answers/summarize.ts [variant]        (default: baseline)
import { readFileSync, existsSync } from "node:fs";

const variant = process.argv[2] ?? "baseline";
const dir = `.claude/hillclimb/answer-quality/${variant}`;
const rows = readFileSync(`${dir}/results.jsonl`, "utf8").trim().split("\n").map((l) => JSON.parse(l));
const errors = existsSync(`${dir}/errors.jsonl`) ? readFileSync(`${dir}/errors.jsonl`, "utf8").trim().split("\n").filter(Boolean) : [];
const ok = rows.filter((r) => r.status === "ok");
const METRICS = ["faithful", "right_behavior", "cite_coverage", "no_bad_cites"] as const;

// Deterministic bootstrap (seeded LCG) so the printed CI doesn't change between runs.
let seed = 12345;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
function meanCI(xs: number[]) {
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  const boots: number[] = [];
  for (let b = 0; b < 2000; b++) {
    let s = 0;
    for (let i = 0; i < xs.length; i++) s += xs[Math.floor(rand() * xs.length)];
    boots.push(s / xs.length);
  }
  boots.sort((a, b) => a - b);
  return { mean, lo: boots[49], hi: boots[1949] };
}
const pct = (x: number) => `${(x * 100).toFixed(0)}%`;
const fmt = (xs: number[]) => {
  if (!xs.length) return "—".padEnd(16);
  const { mean, lo, hi } = meanCI(xs);
  return `${pct(mean)} (${pct(lo)}–${pct(hi)})`.padEnd(16);
};

console.log(`\n${variant}: ${rows.length} rows (${ok.length} ok, ${rows.length - ok.length} truncated), ${errors.length} errors\n`);
const groups: [string, typeof ok][] = [
  ["all", ok],
  ["answerable", ok.filter((r) => r.tags[0] === "answerable")],
  ["  golden", ok.filter((r) => r.tags[1] === "golden")],
  ["  holdout", ok.filter((r) => r.tags[1] === "holdout")],
  ["off-topic", ok.filter((r) => r.tags[0] === "offtopic")],
];
console.log(`${"set".padEnd(12)} ${"n".padStart(3)}  ${METRICS.map((m) => m.padEnd(16)).join(" ")}`);
for (const [name, g] of groups) console.log(`${name.padEnd(12)} ${String(g.length).padStart(3)}  ${METRICS.map((m) => fmt(g.map((r) => r.grade[m]))).join(" ")}`);

// Decline behavior: should decline off-topic, should answer answerable.
const ans = ok.filter((r) => r.tags[0] === "answerable");
const off = ok.filter((r) => r.tags[0] === "offtopic");
const flagged = (r: { meta?: { flagged_gap?: boolean } }) => !!r.meta?.flagged_gap;
const declined = (r: { meta?: { declined?: boolean } }) => !!r.meta?.declined;
console.log(`\nDeclining:`);
console.log(`  off-topic flagged as not covered:   ${off.filter(flagged).length}/${off.length}`);
console.log(`  answerable wrongly declined:         ${ans.filter(declined).length}/${ans.length}`);
console.log(`  answerable with a partial "not found": ${ans.filter((r) => flagged(r) && !declined(r)).length}/${ans.length}`);

// Where right_behavior failed on answerable questions: retrieval or generation?
const rbFail = ans.filter((r) => r.grade.right_behavior === 0);
const retrievalMiss = rbFail.filter((r) => r.meta?.expected_retrieved === false);
console.log(`\nAnswerable questions without the right rule cited: ${rbFail.length}/${ans.length}`);
console.log(`  expected rule not retrieved (retrieval problem):   ${retrievalMiss.length}`);
console.log(`  retrieved but not cited / declined (generation):   ${rbFail.length - retrievalMiss.length}`);

const lat = ok.map((r) => r.latency_s).sort((a, b) => a - b);
const judge = ok.map((r) => r.judge_s).filter((x) => x != null).sort((a, b) => a - b);
const q = (xs: number[], p: number) => xs[Math.min(xs.length - 1, Math.floor(p * xs.length))];
console.log(`\nAnswer time: median ${q(lat, 0.5).toFixed(1)} s, p90 ${q(lat, 0.9).toFixed(1)} s · judge time: median ${q(judge, 0.5).toFixed(0)} s · ` +
  `out tokens median ${q(ok.map((r) => r.out_tokens).sort((a, b) => a - b), 0.5)} · cost $0 (local)`);

console.log(`\nLowest faithfulness:`);
for (const r of [...ok].sort((a, b) => a.grade.faithful - b.grade.faithful).slice(0, 6))
  console.log(`  ${r.prompt_id} ${r.grade.faithful.toFixed(2)}  ${r.prompt}\n      ${r.explanation?.faithful?.slice(0, 220)}`);
