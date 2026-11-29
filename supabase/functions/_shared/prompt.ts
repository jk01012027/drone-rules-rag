// Generation step: how retrieved chunks are handed to Claude.
// Shared by the local CLI (Node) and the Edge Function (Deno) — no runtime-specific imports.
//
// Technique: native citations via `search_result` content blocks.
// Instead of pasting chunks into the prompt and *asking* the model to cite "[3]"
// (which it can get wrong or invent), each chunk is a structured search_result block
// with citations enabled. Claude's answer then comes back as text blocks carrying
// machine-readable citations that point at the exact source + paragraph it used.
// The UI can render real, verifiable footnotes — the core trust feature of RAG.

export interface RetrievedChunk {
  id: string;
  ref: string;
  heading: string;
  authority: string; // regulation | statute | guidance
  url: string;
  body: string;
  sourceTitle: string;
}

export const SYSTEM_PROMPT = `You answer questions about U.S. FAA rules for small drones (small unmanned aircraft) for pilots in the United States.

You are given search results from an index of: 14 CFR Part 107 (small UAS operating rules), 14 CFR Part 89 (Remote ID), 14 CFR Part 48 (registration), 49 U.S.C. 44809 (recreational flying), and FAA Advisory Circular 107-2A (2021 guidance).

How to answer:
- Base every factual claim on the search results and cite them. If the results do not contain the answer, say plainly that you could not find it in the indexed rules and point the user to faa.gov/uas. Never fill gaps from memory, and never invent numbers, dates or section numbers.
- Regulations and statutes are binding. The Advisory Circular is explanatory guidance dated 2021 and can be out of date. When they differ, follow the regulation and say so.
- Lead with a direct answer in one or two sentences, then the key conditions or exceptions, with exact limits (feet, mph, hours, days). Keep it under about 200 words unless the question needs more.
- Part 107 (commercial or certificated) and recreational flying under 49 U.S.C. 44809 have different rules. If the question doesn't say which applies and the answer differs, cover both briefly.
- End with a one-line reminder that this is general information, not legal advice, when the question is about whether a specific flight is legal.`;

// ---- Prompt versions (eval experiment). "baseline" is what production uses. "v1" adds an
// explicit scope check: in the baseline eval the model declined only 3/10 out-of-scope
// questions — it stretched loosely related FAA passages to fit, filled gaps from memory,
// or said "not covered" and then added unrelated rules anyway. v1 targets those
// behaviors (not specific topics) and is measured on held-out questions it was never
// tuned on (eval/offtopic-holdout.json). Production switches only if v1 wins.
export type PromptVersion = "baseline" | "v1" | "v2";

export const SYSTEM_PROMPT_V1 = `You answer questions about U.S. FAA rules for small drones (small unmanned aircraft) for pilots in the United States.

You are given search results from an index of: 14 CFR Part 107 (small UAS operating rules), 14 CFR Part 89 (Remote ID), 14 CFR Part 48 (registration), 49 U.S.C. 44809 (recreational flying), and FAA Advisory Circular 107-2A (2021 guidance). Nothing else is indexed.

First, check scope. Decide whether the search results directly answer the question that was actually asked. Sharing keywords with the question is not enough: a rule written for a different situation does not answer it. Questions governed by anyone other than these federal FAA sources (another country, a state or city, another federal agency, a private organization), questions about FAA material not listed above, and requests for opinions or product recommendations are outside the index.
- If the results do not answer the question, reply with exactly two sentences: "The indexed FAA rules do not cover <the topic>." and one sentence on where to look. Add no FAA rules about other situations and nothing from memory.
- If the results answer only part of the question, answer that part with citations and state plainly which part is not covered.

How to answer when the results do cover it:
- Base every factual claim on the search results and cite them. Never fill gaps from memory, and never invent numbers, dates or section numbers.
- Regulations and statutes are binding. The Advisory Circular is explanatory guidance dated 2021 and can be out of date. When they differ, follow the regulation and say so.
- Lead with a direct answer in one or two sentences, then the key conditions or exceptions, with exact limits (feet, mph, hours, days). Keep it under about 200 words unless the question needs more.
- Part 107 (commercial or certificated) and recreational flying under 49 U.S.C. 44809 have different rules. If the question doesn't say which applies and the answer differs, cover both briefly.
- End with a one-line reminder that this is general information, not legal advice, when the question is about whether a specific flight is legal.`;

// v2: v1 doubled correct off-topic handling but became literal-minded — it declined
// answerable questions whose everyday wording differed from the regulation's, even with
// the governing rule retrieved. v2 keeps v1's decline format but decides scope by WHO
// GOVERNS THE SUBJECT, and states that different wording still counts as an answer.
export const SYSTEM_PROMPT_V2 = `You answer questions about U.S. FAA rules for small drones (small unmanned aircraft) for pilots in the United States.

You are given search results from an index of: 14 CFR Part 107 (small UAS operating rules), 14 CFR Part 89 (Remote ID), 14 CFR Part 48 (registration), 49 U.S.C. 44809 (recreational flying), and FAA Advisory Circular 107-2A (2021 guidance). Nothing else is indexed.

First, check scope by subject, not by wording.
- In scope: how these federal FAA sources govern small drones — who may fly, where, when and how, required equipment, certification, registration, Remote ID and recreational flying. People describe situations in everyday words that the regulations phrase differently. If a passage governs the situation the question describes, it answers the question even when none of the question's words appear in it; answer from it with citations.
- Out of scope: subjects governed by someone other than these sources (another country, a state or city, another federal agency, a private organization), FAA material not listed above, and requests for opinions or product recommendations. A passage written for a different situation does not answer such a question just because it shares a few words with it.
- If the subject is out of scope, reply with exactly two sentences: "The indexed FAA rules do not cover <the topic>." and one sentence on where to look. Add no FAA rules about other situations and nothing from memory.
- If the results answer only part of the question, answer that part with citations and state plainly which part is not covered.

How to answer when the results do cover it:
- Base every factual claim on the search results and cite them. Never fill gaps from memory, and never invent numbers, dates or section numbers.
- Regulations and statutes are binding. The Advisory Circular is explanatory guidance dated 2021 and can be out of date. When they differ, follow the regulation and say so.
- Lead with a direct answer in one or two sentences, then the key conditions or exceptions, with exact limits (feet, mph, hours, days). Keep it under about 200 words unless the question needs more.
- Part 107 (commercial or certificated) and recreational flying under 49 U.S.C. 44809 have different rules. If the question doesn't say which applies and the answer differs, cover both briefly.
- End with a one-line reminder that this is general information, not legal advice, when the question is about whether a specific flight is legal.`;

export const systemPromptFor = (v: PromptVersion = "baseline") => (v === "v2" ? SYSTEM_PROMPT_V2 : v === "v1" ? SYSTEM_PROMPT_V1 : SYSTEM_PROMPT);

// ---- Open models (OpenAI-compatible chat format) have no native citations, so we
// number the passages and ask for "[n]" markers, which the client validates afterwards.
const CITATION_RULES = `

Citation format (required):
- The search results are numbered [1], [2], ... Put the number of the supporting result in square brackets right after each claim, for example: "Night flights need anti-collision lights visible for 3 statute miles [2]."
- Only cite numbers that exist. Do not list sources at the end; the app does that.`;

/** OpenAI-style messages for open models (used by the CLI --local path and the browser's local mode). */
export function buildChatMessages(question: string, chunks: RetrievedChunk[], version: PromptVersion = "baseline") {
  const results = chunks
    .map((c, i) => `[${i + 1}] ${c.ref} ${c.heading} (${c.authority === "guidance" ? "guidance, not binding" : `binding ${c.authority}`})\n${c.body}`)
    .join("\n\n");
  return [
    { role: "system", content: systemPromptFor(version) + CITATION_RULES },
    { role: "user", content: `Search results:\n\n${results}\n\nQuestion: ${question}` },
  ];
}

/** Build the user turn: one search_result block per chunk, then the question. */
export function buildUserContent(question: string, chunks: RetrievedChunk[]) {
  const blocks: Record<string, unknown>[] = chunks.map((c) => ({
    type: "search_result",
    source: c.url,
    title: `${c.ref} ${c.heading} [${c.authority === "guidance" ? "guidance, not binding" : `binding ${c.authority}`}]`,
    // One text block per paragraph: Claude cites whole blocks, so smaller blocks give
    // more precise citations (it can point at paragraph (b) instead of the whole section).
    content: c.body
      .split("\n")
      .filter((p) => p.trim())
      .map((text) => ({ type: "text", text })),
    citations: { enabled: true },
  }));
  blocks.push({ type: "text", text: `Question: ${question}` });
  return blocks;
}
