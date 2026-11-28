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

// ---- Open models (OpenAI-compatible chat format) have no native citations, so we
// number the passages and ask for "[n]" markers, which the client validates afterwards.
const CITATION_RULES = `

Citation format (required):
- The search results are numbered [1], [2], ... Put the number of the supporting result in square brackets right after each claim, for example: "Night flights need anti-collision lights visible for 3 statute miles [2]."
- Only cite numbers that exist. Do not list sources at the end; the app does that.`;

/** OpenAI-style messages for open models (used by the CLI --local path and the browser's local mode). */
export function buildChatMessages(question: string, chunks: RetrievedChunk[]) {
  const results = chunks
    .map((c, i) => `[${i + 1}] ${c.ref} ${c.heading} (${c.authority === "guidance" ? "guidance, not binding" : `binding ${c.authority}`})\n${c.body}`)
    .join("\n\n");
  return [
    { role: "system", content: SYSTEM_PROMPT + CITATION_RULES },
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
