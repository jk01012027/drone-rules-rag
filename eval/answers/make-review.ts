// Writes human-review files for the eval sign-offs:
//   eval/answers/CASES.md  — every input question with its label
//   eval/answers/PILOT.md  — each pilot answer, sentence by sentence, with the judge's verdict
//
//   node eval/answers/make-review.ts
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { loadCases, splitSentences } from "./app.ts";

const cases = loadCases();
const fence = (s: string) => "`".repeat(Math.max(3, (s.match(/`+/g) ?? []).reduce((m, x) => Math.max(m, x.length + 1), 3)));

// ---- CASES.md
const counts = Object.groupBy(cases, (c) => c.meta.set);
let md = `# Answer-quality eval: input questions\n\n${cases.length} cases: ${Object.entries(counts).map(([k, v]) => `${v!.length} ${k}`).join(", ")}.\n\n`;
md += "Answerable questions are labelled with the binding section(s) a good answer should cite. Off-topic questions should be declined (the index only covers U.S. federal drone rules).\n\n";
md += "| id | set | question | expected |\n|---|---|---|---|\n";
for (const c of cases) md += `| ${c.id} | ${c.meta.set} | ${c.prompt.replace(/\|/g, "\\|")} | ${c.meta.kind === "offtopic" ? `decline: ${c.meta.why}` : c.meta.expect.join("; ")} |\n`;
writeFileSync("eval/answers/CASES.md", md);

// ---- FRESH.md / FRESH2.md — the real-question sets, for human review before they are ever run
const cell = (x?: string) => String(x ?? "").replace(/\|/g, "\\|");
function freshReview(file: string, out: string, prefix: string, title: string, howChosen: string) {
  const fresh = JSON.parse(readFileSync(file, "utf8")) as { q: string; kind: string; expect?: string[]; why?: string; label_note?: string; source: string }[];
  let fm = `# ${title}: review before running\n\n${fresh.length} real questions the public sent the FAA (faa.gov FAQ pages, public domain). ${howChosen} `;
  fm += `Labels were derived from the indexed regulation text, never from system output, and this set has not been run through the system.\n\n`;
  fm += `- **answerable** (${fresh.filter((f) => f.kind === "answerable").length}): a good answer must cite at least one listed section.\n`;
  fm += `- **offtopic** (${fresh.filter((f) => f.kind === "offtopic").length}): the index does not cover it; the right behavior is to say so.\n\n`;
  fm += "| id | kind | question | expected | why / label note | source |\n|---|---|---|---|---|---|\n";
  fresh.forEach((f, i) => (fm += `| ${prefix}${String(i + 1).padStart(2, "0")} | ${f.kind} | ${cell(f.q)} | ${cell((f.expect ?? []).join("; ")) || "decline"} | ${cell(f.label_note ?? f.why)} | [faa.gov](${f.source}) |\n`));
  writeFileSync(out, fm);
}
freshReview("eval/fresh-holdout.json", "eval/answers/FRESH.md", "f", "Fresh held-out set", "Chosen to avoid near-duplicates of every earlier eval question.");
freshReview("eval/fresh2-holdout.json", "eval/answers/FRESH2.md", "r", "Second fresh set (test set for the retrieval work)",
  "Drawn from the 142 questions in the FAQ's UAS topic after removing the 19 already used in the first fresh set, near-duplicates of any earlier eval question, and questions that only make sense in context. Every remaining question the indexed text can answer was kept; off-topic questions were a seeded random sample of 11, two of which turned out to be partly answerable and were relabelled.");

// ---- PILOT.md
const dir = ".claude/hillclimb/answer-quality-pilot/baseline";
if (existsSync(`${dir}/results.jsonl`)) {
  const rows = readFileSync(`${dir}/results.jsonl`, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  let p = `# Pilot: ${rows.length} real answers, graded\n\nModel: drone-qwen (Qwen3-8B, thinking off). Judge: drone-qwen with thinking on, greedy decoding.\n\n`;
  p += "| id | faithful | right behavior | cite coverage | no bad cites | answer time | judge time |\n|---|---|---|---|---|---|---|\n";
  for (const r of rows) p += `| ${r.prompt_id} | ${r.grade.faithful.toFixed(2)} | ${r.grade.right_behavior} | ${r.grade.cite_coverage.toFixed(2)} | ${r.grade.no_bad_cites} | ${r.latency_s.toFixed(1)} s | ${r.judge_s?.toFixed(0)} s |\n`;
  for (const r of rows) {
    const trace = JSON.parse(readFileSync(`${dir}/traces/${r.prompt_id}_rep0.json`, "utf8"));
    const answer = trace.find((t: { role: string }) => t.role === "assistant")?.content ?? "";
    const verdict = JSON.parse(trace.find((t: { role: string }) => t.role === "tool_result")?.content ?? '{"sentences":[]}');
    const sents = splitSentences(answer);
    p += `\n---\n\n## ${r.prompt_id}: ${r.prompt}\n\n**Right behavior:** ${r.grade.right_behavior ? "yes" : "no"} (${r.explanation.right_behavior})\n\n`;
    p += `**Retrieved & cited:** ${(r.meta.cited_refs ?? []).join("; ") || "nothing cited"}\n\n`;
    p += "| # | sentence | type | support | judge's reason |\n|---|---|---|---|---|\n";
    for (const s of sents) {
      const v = verdict.sentences.find((x: { n: number }) => x.n === s.n) ?? {};
      const cell = (x: string) => String(x ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");
      p += `| S${s.n} | ${cell(s.text)} | ${v.type ?? "?"} | ${v.support ?? "?"} | ${cell(v.reason)} |\n`;
    }
    const f = fence(answer);
    p += `\n<details><summary>Full answer text</summary>\n\n${f}\n${answer}\n${f}\n</details>\n`;
  }
  writeFileSync("eval/answers/PILOT.md", p);
}
console.log("wrote eval/answers/CASES.md" + (existsSync(`${dir}/results.jsonl`) ? " and eval/answers/PILOT.md" : ""));
