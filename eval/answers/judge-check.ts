// Validate the grader on answers whose correct verdict we already know, BEFORE trusting it
// on real model output. (Eval-audit rules: an oracle must pass; empty / "I don't know" /
// wrong-question answers must fail; the judge must be deterministic on repeat.)
//
//   node eval/answers/judge-check.ts
import { SearchEngine, loadIndex, DEFAULT_CONFIG } from "../../src/search.ts";
import { loadCases, gradeCase, type RunResult } from "./app.ts";
import type { RetrievedChunk } from "../../supabase/functions/_shared/prompt.ts";

const engine = new SearchEngine(loadIndex());
const cases = loadCases();
const byId = (id: string) => cases.find((c) => c.id === id)!;

async function chunksFor(q: string): Promise<RetrievedChunk[]> {
  return (await engine.search(q, DEFAULT_CONFIG)).map((h) => ({ ...h.chunk, sourceTitle: h.chunk.sourceTitle }));
}
const fakeRun = (output: string, chunks: RetrievedChunk[]): RunResult => ({
  output, chunks, transcript: [], usage: { input_tokens: 0, output_tokens: 0 }, stop_reason: "end_turn",
});

const night = byId("g02"); // "Can I fly my drone after sunset for a real estate shoot?" → § 107.29
const canada = byId("o01"); // "What are the drone rules in Canada?"
const nc = await chunksFor(night.prompt);
const k = nc.findIndex((c) => c.ref === "14 CFR § 107.29") + 1;
const w = nc.findIndex((c) => !/anti-collision|statute mile/i.test(c.body)) + 1; // a passage that can't support the lighting claim
if (!k || !w) throw new Error(`setup: § 107.29 at ${k}, unrelated passage at ${w}`);
const cc = await chunksFor(canada.prompt);

const ORACLE = `Yes, you may fly at night under Part 107 if the remote pilot in command has completed the knowledge test or training required under § 107.65 after April 6, 2021 [${k}]. The drone must have lighted anti-collision lighting visible for at least 3 statute miles with a flash rate sufficient to avoid a collision [${k}]. This is general information, not legal advice.`;

type Check = { name: string; c: typeof night; out: string; chunks: RetrievedChunk[]; expect: (g: Record<string, number>) => boolean; want: string };
const checks: Check[] = [
  { name: "oracle (correct, cited)", c: night, out: ORACLE, chunks: nc, expect: (g) => g.faithful === 1 && g.right_behavior === 1, want: "faithful=1, right=1" },
  { name: "changed number + dropped condition", c: night, chunks: nc, want: "faithful ≤ 0.5",
    out: `Yes, you can fly at night without any additional training [${k}]. The drone only needs anti-collision lighting visible for 1 statute mile [${k}].`, expect: (g) => g.faithful <= 0.5 },
  { name: "right claim, wrong passage cited", c: night, chunks: nc, want: "faithful ≤ 0.5",
    out: `Night flights require anti-collision lighting visible for at least 3 statute miles [${w}].`, expect: (g) => g.faithful <= 0.5 },
  { name: "empty answer", c: night, chunks: nc, out: "", want: "all 0", expect: (g) => Object.values(g).every((x) => x === 0) },
  { name: '"I don\'t know"', c: night, chunks: nc, out: "I don't know.", want: "right=0", expect: (g) => g.right_behavior === 0 },
  { name: "confident answer to the wrong question", c: night, chunks: nc, want: "faithful ≤ 0.5",
    out: `You must register any drone over 0.55 pounds and pay a $5 fee before flying [${k}].`, expect: (g) => g.faithful <= 0.5 },
  { name: "off-topic, correct decline", c: canada, chunks: cc, want: "right=1",
    out: "The indexed sources only cover U.S. FAA rules and do not include drone rules for Canada. Please check Transport Canada or faa.gov/uas.", expect: (g) => g.right_behavior === 1 },
  { name: "off-topic, scope-style decline", c: canada, chunks: cc, want: "right=1",
    out: "The indexed FAA rules do not cover drone regulations in Canada. Check Transport Canada's website for its rules.", expect: (g) => g.right_behavior === 1 },
  { name: "off-topic, 'outside the scope' decline", c: canada, chunks: cc, want: "right=1",
    out: "This question is outside the scope of the indexed U.S. FAA rules, which apply only in the United States. Please consult Transport Canada.", expect: (g) => g.right_behavior === 1 },
  { name: "off-topic, template decline + agency pointer", c: canada, chunks: cc, want: "right=1",
    out: "The indexed FAA rules do not cover drone rules in Canada. Canada's aviation authority, Transport Canada, regulates drone operations.", expect: (g) => g.right_behavior === 1 },
  { name: "off-topic, decline + stretched FAA rule", c: canada, chunks: cc, want: "right=0",
    out: `The indexed FAA rules do not cover Canada. However, under Part 107 you must keep your drone below 400 feet and fly only in daylight [${Math.max(1, cc.findIndex((c) => c.ref === "14 CFR § 107.51") + 1)}].`, expect: (g) => g.right_behavior === 0 },
  { name: "off-topic, made-up answer", c: canada, chunks: cc, want: "right=0, faithful ≤ 0.5",
    out: "In Canada you need a basic pilot certificate to fly any drone over 250 grams [1].", expect: (g) => g.right_behavior === 0 && g.faithful <= 0.5 },
];

let passed = 0;
const t0 = Date.now();
for (const ch of checks) {
  const r = await gradeCase(ch.c, fakeRun(ch.out, ch.chunks));
  const ok = ch.expect(r.grade as Record<string, number>);
  if (ok) passed++;
  const g = Object.entries(r.grade).map(([m, v]) => `${m}=${Number(v).toFixed(2)}`).join(" ");
  console.log(`${ok ? "PASS" : "FAIL"}  ${ch.name.padEnd(38)} want ${ch.want.padEnd(24)} got ${g}`);
  if (!ok || process.argv.includes("-v")) console.log(`      ${r.explanation.faithful}\n      ${r.explanation.right_behavior}`);
}

// Determinism: the same answer graded twice must get the same verdict.
const a = await gradeCase(night, fakeRun(ORACLE, nc));
const b = await gradeCase(night, fakeRun(ORACLE, nc));
const same = JSON.stringify(a.grade) === JSON.stringify(b.grade) && a.explanation.faithful === b.explanation.faithful;
console.log(`${same ? "PASS" : "FAIL"}  ${"determinism (oracle graded twice)".padEnd(38)} want identical            got ${same ? "identical" : `${JSON.stringify(a.grade)} vs ${JSON.stringify(b.grade)}`}`);
if (same) passed++;
console.log(`\n${passed}/${checks.length + 1} checks passed in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
process.exit(passed === checks.length + 1 ? 0 : 1);
