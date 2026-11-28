// Step 3: sections -> retrieval chunks.
//
// Two techniques here:
// 1. Structure-aware packing: we never cut mid-paragraph. Paragraphs of one section
//    are packed greedily until the embedding model's token window would overflow.
//    (gte-small silently TRUNCATES anything past 512 tokens — a classic silent bug:
//    the tail of a long chunk just isn't searchable. We measure with the real tokenizer.)
// 2. Contextual chunk headers: every chunk is prefixed with its hierarchy
//    ("14 CFR Part 107 > Subpart B—Operating Rules > § 107.29 Operation at night.").
//    A paragraph like "(b) No person may..." is meaningless alone; the header tells both
//    the embedding model and BM25 what it is about. This is the zero-cost cousin of
//    Anthropic's LLM-written "Contextual Retrieval" (see scripts/contextualize.ts).
import { countTokens } from "./embed.ts";
import type { Authority, Section } from "./parsers.ts";

export interface Chunk {
  id: string;
  sourceId: string;
  sourceTitle: string;
  authority: Authority;
  ref: string;
  heading: string;
  url: string;
  page?: number;
  header: string; // contextual header
  body: string; // the original text (what we show and cite)
  context?: string; // optional LLM-written situating context (contextual retrieval)
  embedding?: number[];
}

/** The exact text that gets embedded and keyword-indexed. */
export function indexText(c: Chunk): string {
  return [c.header, c.context, c.body].filter(Boolean).join("\n\n");
}

const MAX_TOKENS = 460; // headroom under gte-small's 512 for header + special tokens

export async function chunkSections(sections: Section[]): Promise<Chunk[]> {
  const chunks: Chunk[] = [];
  for (const s of sections) {
    const header = `${s.path.join(" > ")} > ${s.ref} ${s.heading}`;
    const headerTokens = await countTokens(header);
    const budget = MAX_TOKENS - headerTokens;

    // Split any single paragraph that alone exceeds the budget (rare: long PDF runs).
    const paras: string[] = [];
    for (const p of s.paragraphs) {
      if ((await countTokens(p)) <= budget) paras.push(p);
      else paras.push(...(await splitBySentence(p, budget)));
    }

    let buf: string[] = [];
    let part = 0;
    const emit = () => {
      if (!buf.length) return;
      part++;
      chunks.push({
        id: `${s.sourceId}:${s.ref.replace(/^.*?(§|¶)\s*/, "")}${part > 1 ? `#${part}` : ""}`,
        sourceId: s.sourceId,
        sourceTitle: s.sourceTitle,
        authority: s.authority,
        ref: s.ref,
        heading: s.heading,
        url: s.url,
        page: s.page,
        header: part > 1 ? `${header} (continued)` : header,
        body: buf.join("\n"),
      });
      buf = [];
    };
    for (const p of paras) {
      if (buf.length && (await countTokens([...buf, p].join("\n"))) > budget) emit();
      buf.push(p);
    }
    emit();
  }
  // Ids must be unique (they're primary keys). A PDF can repeat a paragraph number
  // (e.g. a cross-reference that looks like a heading), so suffix any repeats.
  const seen = new Map<string, number>();
  for (const c of chunks) {
    const n = (seen.get(c.id) ?? 0) + 1;
    seen.set(c.id, n);
    if (n > 1) c.id = `${c.id}~${n}`;
  }
  return chunks;
}

async function splitBySentence(text: string, budget: number): Promise<string[]> {
  const sentences = text.match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g) ?? [text];
  const out: string[] = [];
  let buf = "";
  for (const s of sentences) {
    const next = buf ? `${buf} ${s.trim()}` : s.trim();
    if (buf && (await countTokens(next)) > budget) {
      out.push(buf);
      buf = s.trim();
    } else buf = next;
  }
  if (buf) out.push(buf);
  return out;
}
