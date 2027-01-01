import { chapterAnchor, stepAnchor } from "../lib/render";
import type { RecordedChapter } from "../../src/help/types";

/** Uma entrada do índice de busca do site (chaves curtas: o arquivo é baixado pelo navegador). */
export interface SearchEntry {
  /** id do capítulo (pasta da página). */
  i: string;
  /** Título do capítulo, com número. */
  c: string;
  /** Título do passo ("" = introdução do capítulo). */
  s: string;
  /** Âncora do trecho dentro da página do capítulo. */
  a: string;
  /** Texto sem Markdown. */
  t: string;
}

/** Tira a marcação Markdown para o trecho ficar legível na busca. */
export const plainText = (s: string): string =>
  s.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[*_`>#|]/g, "").replace(/\s+/g, " ").trim();

export function buildSearchIndex(chapters: RecordedChapter[]): SearchEntry[] {
  const out: SearchEntry[] = [];
  for (const c of chapters) {
    const ct = `${c.number}. ${c.title}`;
    out.push({ i: c.id, c: ct, s: "", a: chapterAnchor(c), t: plainText(c.intro) });
    c.steps.forEach((s, n) => {
      const notes = (s.notes ?? []).map((x) => plainText(x.text)).join(" ");
      const legend = s.legend.map(plainText).join(" ");
      out.push({ i: c.id, c: ct, s: s.title, a: stepAnchor(c, n, s), t: plainText([s.text, legend, notes].join(" ")) });
    });
  }
  return out;
}
