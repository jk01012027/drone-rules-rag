// Step 2: turn raw files (XML / HTML / PDF) into clean, *structured* sections.
//
// Lesson: the single biggest quality lever in most RAG systems is ingestion, not the
// LLM. Regulations already have a perfect natural chunk boundary (the § section), so
// we parse the structure instead of blindly cutting every N characters. Each section
// keeps its hierarchy path (Part > Subpart > Section) so we can prepend it later.
import { readFile } from "node:fs/promises";
import { extractText, getDocumentProxy } from "unpdf";
import type { Source } from "./sources.ts";

export type Authority = "regulation" | "statute" | "guidance";

export interface Section {
  sourceId: string;
  sourceTitle: string;
  authority: Authority;
  ref: string; // human citation, e.g. "14 CFR § 107.29" or "AC 107-2A ¶ 5.4.1"
  heading: string; // e.g. "Operation at night."
  path: string[]; // hierarchy, e.g. ["14 CFR Part 107", "Subpart B—Operating Rules"]
  url: string; // deep link for the citation
  paragraphs: string[]; // body, one entry per paragraph (used for packing chunks)
  page?: number;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", sect: "§", mdash: "—", ndash: "–", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“" };

export function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
}

const stripTags = (s: string) => decodeEntities(s.replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();

// ---------- eCFR XML (14 CFR parts) ----------
export async function parseEcfr(src: Source): Promise<Section[]> {
  const xml = await readFile(`data/raw/${src.file}`, "utf8");
  const partNo = src.id.replace("14cfr", "");
  const sections: Section[] = [];
  // Split on subparts first so every section knows its parent subpart.
  const subpartBlocks = xml.split(/<DIV6 [^>]*TYPE="SUBPART"[^>]*>/).slice(1);
  const blocks = subpartBlocks.length ? subpartBlocks : [xml];
  for (const block of blocks) {
    const subpart = subpartBlocks.length ? stripTags(block.match(/<HEAD>([\s\S]*?)<\/HEAD>/)?.[1] ?? "") : "";
    for (const m of block.matchAll(/<DIV8 N="([^"]+)"[^>]*TYPE="SECTION"[^>]*>([\s\S]*?)<\/DIV8>/g)) {
      const [, num, body] = m;
      const head = stripTags(body.match(/<HEAD>([\s\S]*?)<\/HEAD>/)?.[1] ?? "");
      const heading = head.replace(/^§\s*[\d.]+\s*/, "");
      if (/\[Reserved\]/i.test(heading)) continue; // empty placeholder sections add only noise
      const paragraphs = [...body.replace(/<CITA[\s\S]*?<\/CITA>/g, "").matchAll(/<(?:P|FP)>([\s\S]*?)<\/(?:P|FP)>/g)]
        .map((p) => stripTags(p[1]))
        .filter(Boolean);
      if (!paragraphs.length) continue;
      sections.push({
        sourceId: src.id,
        sourceTitle: src.title,
        authority: "regulation",
        ref: `14 CFR § ${num}`,
        heading,
        path: [src.title, subpart].filter(Boolean),
        url: `https://www.ecfr.gov/current/title-14/part-${partNo}/section-${num}`,
        paragraphs,
      });
    }
  }
  return sections;
}

// ---------- U.S. Code HTML (govinfo) ----------
export async function parseUsCode(src: Source): Promise<Section[]> {
  const html = await readFile(`data/raw/${src.file}`, "utf8");
  // Keep only the statute text; skip editorial notes / amendment history.
  const paragraphs = [...html.matchAll(/<p class="statutory-body[^"]*"[^>]*>([\s\S]*?)<\/p>/g)].map((m) => stripTags(m[1])).filter(Boolean);
  return [
    {
      sourceId: src.id,
      sourceTitle: src.title,
      authority: "statute",
      ref: "49 U.S.C. § 44809",
      heading: "Exception for limited recreational operations of unmanned aircraft",
      path: ["49 U.S.C. Chapter 448 — Unmanned Aircraft Systems"],
      url: src.publicUrl,
      paragraphs,
    },
  ];
}

// ---------- PDF (FAA Advisory Circular) ----------
// PDFs are the messiest input: running headers, page numbers, a table of contents,
// and hyphenated line wraps. We strip the noise, then split on the AC's own numbered
// paragraphs ("5.4.1 Title.") so chunks follow the author's structure.
export async function parsePdf(src: Source): Promise<Section[]> {
  const pdf = await getDocumentProxy(new Uint8Array(await readFile(`data/raw/${src.file}`)));
  const { text: pages } = await extractText(pdf, { mergePages: false });
  const sections: Section[] = [];
  let chapter = "";
  let cur: Section | null = null;
  let para: string[] = [];

  const flushPara = () => {
    if (cur && para.length) cur.paragraphs.push(para.join(" ").replace(/\s+/g, " ").trim());
    para = [];
  };
  const flushSection = () => {
    flushPara();
    if (cur && cur.paragraphs.join("").length > 40) sections.push(cur);
    cur = null;
  };

  pages.forEach((pageText, i) => {
    const page = i + 1;
    if (/\.{8,}/.test(pageText)) return; // table-of-contents pages: dotted leaders
    const lines = pageText.split("\n").map((l) => l.trim());
    for (const line of lines) {
      if (!line) continue;
      if (/^\d{1,2}\/\d{1,2}\/\d{2}\s+AC 107-2A/.test(line)) continue; // running header
      if (/^([A-Z]-)?\d+-\d+$|^[ivx]+$/i.test(line)) continue; // page numbers like 5-3, C-2, iii
      const ch = line.match(/^(CHAPTER \d+|APPENDIX [A-Z])\.\s*(.+)$/);
      if (ch) {
        flushSection();
        chapter = `${ch[1][0]}${ch[1].slice(1).toLowerCase()}. ${titleCase(ch[2])}`;
        continue;
      }
      // Numbered paragraph start: "5.4.1 Registration and Permit ... . Body text"
      const np = line.match(/^((?:[A-Z]\.)?\d+(?:\.\d+)+)\s+([A-Z][^.]{2,120}?)\.\s*(.*)$/);
      if (np) {
        flushSection();
        cur = {
          sourceId: src.id,
          sourceTitle: src.title,
          authority: "guidance",
          ref: `AC 107-2A ¶ ${np[1]}`,
          heading: np[2],
          path: [src.title, chapter].filter(Boolean),
          url: `${src.publicUrl}#page=${page}`,
          paragraphs: [],
          page,
        };
        if (np[3]) para.push(np[3]);
        continue;
      }
      if (!cur) continue;
      // Join hyphenated line wraps ("for" + "eign" -> "foreign"), else join with a space.
      if (para.length && para[para.length - 1].endsWith("-") && /^[a-z]/.test(line)) {
        para[para.length - 1] = para[para.length - 1].slice(0, -1) + line;
      } else {
        para.push(line);
      }
      // Treat a line ending a sentence as a soft paragraph boundary for packing.
      if (/[.:;]$/.test(line) && para.join(" ").length > 400) flushPara();
    }
  });
  flushSection();
  return sections;
}

function titleCase(s: string) {
  return s.toLowerCase().replace(/\b(\w)/g, (c) => c.toUpperCase()).replace(/\b(Uas|Faa|Pic)\b/g, (w) => w.toUpperCase());
}

export async function parseSource(src: Source): Promise<Section[]> {
  if (src.kind === "ecfr") return parseEcfr(src);
  if (src.kind === "uscode") return parseUsCode(src);
  return parsePdf(src);
}
