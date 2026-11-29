// Summarize answer-quality runs: per-set means with 95% bootstrap intervals, paired deltas
// between variants (same questions, averaged over reps), run-to-run flip rates (a direct
// noise estimate), decline behavior, and latency. Recomputed from the raw rows; refuses to
// compare variants graded by different judge versions.
//
//   node eval/answers/summarize.ts              # every variant on disk (baseline, v1, ...)
//   node eval/answers/summarize.ts baseline v1
import { readFileSync, existsSync, readdirSync } from "node:fs";

const FLOW = ".claude/hillclimb/answer-quality";
const variants = process.argv.length > 2 ? process.argv.slice(2)
  : readdirSync(FLOW).filter((d) => /^(baseline|v\d+)$/.test(d) && existsSync(`${FLOW}/${d}/results.jsonl`)).sort((a, b) => (a === "baseline" ? -1 : b === "baseline" ? 1 : Number(a.slice(1)) - Number(b.slice(1))));
type Row = { prompt_id: string; rep: number; status: string; tags: string[]; grade: Record<string, number>; meta?: Record<string, unknown>; latency_s: number; judge_s?: number; out_tokens?: number; prompt: string; explanation?: Record<string, string> };
const load = (v: string) => {
  const rows: Row[] = readFileSync(`${FLOW}/${v}/results.jsonl`, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const errors = existsSync(`${FLOW}/${v}/errors.jsonl`) ? readFileSync(`${FLOW}/${v}/errors.jsonl`, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  const scored = new Set(rows.map((r) => `${r.prompt_id}/${r.rep}`));
  return { rows: rows.filter((r) => r.status === "ok"), unscored: [...new Set(errors.map((e) => `${e.prompt_id}/${e.rep}`))].filter((k) => !scored.has(k)) };
};
const data = Object.fromEntries(variants.map((v) => [v, load(v)]));

const judgeVersions = new Set(variants.flatMap((v) => data[v].rows.map((r) => String(r.meta?.judge_version ?? "1"))));
if (judgeVersions.size > 1) {
  console.error(`refusing to compare: rows were graded by judge versions ${[...judgeVersions].join(", ")} — run regrade.ts on the older variant first`);
  process.exit(2);
}

// Per-case mean over reps: the unit of comparison is the question, not the run.
const repsOf = (v: string, id: string) => data[v].rows.filter((r) => r.prompt_id === id);
const caseMean = (v: string, id: string, m: string) => { const rs = repsOf(v, id); return rs.reduce((a, r) => a + r.grade[m], 0) / rs.length; };

let seed = 12345; // deterministic bootstrap
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
function ci(xs: number[]) {
  const mean = xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
  const boots: number[] = [];
  for (let b = 0; b < 2000; b++) {
    let s = 0;
    for (let i = 0; i < xs.length; i++) s += xs[Math.floor(rand() * xs.length)];
    boots.push(s / xs.length);
  }
  boots.sort((a, b) => a - b);
  return { mean, lo: boots[49], hi: boots[1949] };
}
const pct = (x: number) => `${x >= 0 ? "" : "−"}${Math.abs(x * 100).toFixed(0)}%`;
const cell = (xs: number[]) => (xs.length ? (({ mean, lo, hi }) => `${pct(mean)} (${pct(lo)}–${pct(hi)})`)(ci(xs)) : "—").padEnd(17);

const GROUPS: [string, (r: Row) => boolean][] = [
  ["answerable", (r) => r.tags[0] === "answerable" && !String(r.tags[1]).startsWith("fresh")],
  ["off-topic (seen)", (r) => r.tags[1] === "offtopic"],
  ["off-topic HELD-OUT", (r) => r.tags[1] === "offtopic-holdout"], // inspected after round 3: spent
  ["FRESH answerable", (r) => r.tags[1] === "fresh" && r.tags[0] === "answerable"],
  ["FRESH off-topic", (r) => r.tags[1] === "fresh" && r.tags[0] === "offtopic"],
  ["FRESH2 answerable", (r) => r.tags[1] === "fresh2" && r.tags[0] === "answerable"],
  ["FRESH2 off-topic", (r) => r.tags[1] === "fresh2" && r.tags[0] === "offtopic"],
];
const METRICS = ["right_behavior", "faithful", "cite_coverage"];

for (const v of variants) {
  const reps = [...new Set(data[v].rows.map((r) => r.rep))].sort();
  console.log(`${v}: ${data[v].rows.length} scored answers, reps ${reps.join(",")}${data[v].unscored.length ? `, unscored (grader errors): ${data[v].unscored.join(", ")}` : ""}`);
}
console.log(`judge version: ${[...judgeVersions][0]} · per-question scores are averaged over reps\n`);

for (const m of METRICS) {
  console.log(`== ${m}`);
  console.log(`${"set".padEnd(20)} ${"n".padStart(3)}  ${variants.map((v) => v.padEnd(17)).join(" ")}${variants.length > 1 ? "paired Δ vs baseline" : ""}`);
  for (const [name, f] of GROUPS) {
    const ids = [...new Set(data[variants[0]].rows.filter(f).map((r) => r.prompt_id))].filter((id) => variants.every((v) => repsOf(v, id).length));
    const cols = variants.map((v) => cell(ids.map((id) => caseMean(v, id, m))));
    const deltas = variants.slice(1).map((v) => {
      const d = ci(ids.map((id) => caseMean(v, id, m) - caseMean(variants[0], id, m)));
      return `${v}: ${d.mean >= 0 ? "+" : ""}${pct(d.mean)} (${pct(d.lo)}…${pct(d.hi)})${d.lo > 0 || d.hi < 0 ? " *" : ""}`;
    });
    console.log(`${name.padEnd(20)} ${String(ids.length).padStart(3)}  ${cols.join(" ")}${deltas.join("  ")}`);
  }
  console.log("");
}
console.log("* = 95% interval excludes zero\n");

// Run-to-run noise: how often does the SAME question get a different right_behavior
// verdict between rep 0 and rep 1 of the SAME variant? (Generation + judge randomness.)
console.log("Run-to-run flips (same variant, rep 0 vs rep 1, right_behavior):");
for (const v of variants) {
  const ids = [...new Set(data[v].rows.map((r) => r.prompt_id))].filter((id) => repsOf(v, id).length >= 2);
  if (!ids.length) { console.log(`  ${v.padEnd(9)} (only one rep)`); continue; }
  const flips = ids.filter((id) => { const [a, b] = repsOf(v, id).sort((x, y) => x.rep - y.rep); return a.grade.right_behavior !== b.grade.right_behavior; });
  console.log(`  ${v.padEnd(9)} ${flips.length}/${ids.length} questions flipped (${pct(flips.length / ids.length)})${flips.length ? `: ${flips.join(" ")}` : ""}`);
}

console.log("\nDeclining (mechanism check, counted over all answers):");
for (const v of variants) {
  const rows = data[v].rows;
  const off = rows.filter((r) => r.tags[0] === "offtopic");
  const ans = rows.filter((r) => r.tags[0] === "answerable");
  const wrongIds = [...new Set(ans.filter((r) => r.meta?.declined).map((r) => r.prompt_id))];
  console.log(`  ${v.padEnd(9)} off-topic flagged ${off.filter((r) => r.meta?.flagged_gap).length}/${off.length} · answerable wrongly declined ${ans.filter((r) => r.meta?.declined).length}/${ans.length}${wrongIds.length ? ` (${wrongIds.join(" ")})` : ""}`);
}

console.log("\nSpeed:");
const q = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))];
for (const v of variants) {
  const rows = data[v].rows;
  console.log(`  ${v.padEnd(9)} answer median ${q(rows.map((r) => r.latency_s), 0.5).toFixed(1)} s (p90 ${q(rows.map((r) => r.latency_s), 0.9).toFixed(1)} s) · out tokens median ${q(rows.map((r) => r.out_tokens ?? 0), 0.5)} · cost $0`);
}
