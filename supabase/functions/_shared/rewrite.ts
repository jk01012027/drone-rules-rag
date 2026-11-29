// LLM-assisted retrieval: prompt builders shared by the CLI, the eval, the Edge Function
// and (mirrored) the website. No runtime imports, so Node and Deno can both load it.
//
// Why this exists: real users ask BROAD questions ("Who can fly a drone?") in everyday
// words, while the rules are written in narrow legal vocabulary ("remote pilot
// certificate", "limited recreational operations"). Keyword search and a small embedding
// model both miss that gap; the fresh real-question set showed the right rule reached
// the top 8 only about half the time. Three standard fixes, measured in eval/retrieval-llm.ts:
//
//   multi-query  (query time) an LLM splits the question into specific searches in the
//                regulations' vocabulary; each is searched and the lists are fused (RRF)
//   HyDE         (query time) an LLM writes a hypothetical regulation-style passage that
//                would answer the question; it is searched alongside the question
//   doc2query    (index time) an LLM writes the everyday questions each passage answers;
//                they are indexed with the passage, so no LLM is needed at query time
//
// Outcome: doc2query won on the dev sets but not on the frozen second fresh set (Hit@8
// 90% → 81%), so production still runs the plain hybrid search. These stay here as a
// measured, documented experiment (docs/RAG-GUIDE.md §6).

const CORPUS = `U.S. federal drone rules: 14 CFR Part 107 (small unmanned aircraft operating rules, remote pilot certification, waivers, operations over people and at night), Part 89 (Remote ID), Part 48 (registration and marking), 49 U.S.C. 44809 (limited recreational operations) and FAA Advisory Circular 107-2A (guidance on Part 107)`;

type Msg = { role: "system" | "user"; content: string };

// ---------------- multi-query rewriting ----------------
export const REWRITE_SCHEMA = {
  type: "object",
  properties: { queries: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 4 } },
  required: ["queries"],
};
export function buildRewriteMessages(question: string): Msg[] {
  return [
    {
      role: "system",
      content: `You write search queries for a search engine over ${CORPUS}.
Given a user's question, write 3 short, specific search queries that together find every rule needed to answer it.
- Use the formal terms these regulations use, not everyday words (for example "small unmanned aircraft" rather than "drone").
- If the question is broad, split it into the separate rules it touches.
- Do not answer the question. Return only the queries.`,
    },
    { role: "user", content: question },
  ];
}

// ---------------- HyDE (hypothetical document embeddings) ----------------
export function buildHydeMessages(question: string): Msg[] {
  return [
    {
      role: "system",
      content: `Write one short passage (60-100 words) in the style of ${CORPUS} that would answer the user's question. Write it as regulation or guidance text, using the formal vocabulary of these documents. It is only used to search for the real text, so do not add caveats or say that you are unsure. Reply with only the passage.`,
    },
    { role: "user", content: question },
  ];
}

// ---------------- never search with an LLM's guessed citations ----------------
// Measured failure (eval/retrieval-llm.ts, first run): 173 of 210 rewritten queries and
// 64 of 70 HyDE passages named sections or documents, often wrongly ("dropping objects"
// became "107.33, 107.31, 107.53"; the rule is § 107.23). Keyword search matches such
// tokens exactly, so one invented number drags in the wrong rule, and "14 CFR Part 107"
// matches every chunk header. So citations are stripped from LLM text before it is
// searched; the user's own question is never stripped (a user typing "107.29" means it).
export function stripCitations(s: string): string {
  return s
    .replace(/\b\d+\s*(?:U\.?\s?S\.?\s?C\.?|C\.?F\.?R\.?)(?=\s|$|[,;:)])/gi, " ") // "14 CFR", "49 U.S.C."
    .replace(/\b(?:U\.S\.C\.|USC|CFR)(?=\s|$|[,;:)])/gi, " ")
    .replace(/§+\s*[\d.]+(?:\([a-z0-9]+\))*/gi, " ") // "§ 107.29(b)"
    .replace(/\b(?:part|section|sec\.|paragraph|subpart)\s+[\dA-Z][\d.]*(?:\([a-z0-9]+\))*/gi, " ") // "Part 107", "paragraph 107.33"
    .replace(/\b(?:FAA\s+)?(?:AC|Advisory Circular)\s*107-2A?\b/gi, " ")
    .replace(/\bAdvisory Circular\b/gi, " ")
    .replace(/\b\d{2,5}\.\d+(?:\([a-z0-9]+\))*/g, " ") // bare "107.29", "89.115(a)"
    .replace(/\b44809\b/g, " ")
    .replace(/\(\s*\)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// ---------------- doc2query (index-time question generation) ----------------
export const DOC_QUESTIONS_SCHEMA = {
  type: "object",
  properties: { questions: { type: "array", items: { type: "string" }, minItems: 3, maxItems: 5 } },
  required: ["questions"],
};
export function buildDocQuestionMessages(passage: string): Msg[] {
  return [
    {
      role: "system",
      content: `You help a search engine over ${CORPUS}.
Given one passage, write 4 different questions that members of the public (hobby flyers, people flying for work, people new to drones) would type into a search box and that this passage answers.
- Use their everyday words, not the passage's legal terms.
- Vary them: some specific, some broad.
- Only questions this passage actually answers. Return only the questions.`,
    },
    { role: "user", content: passage },
  ];
}
