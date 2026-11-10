import { chapterAnchor, stepAnchor } from "./manualHtml";
import type { RecordedChapter } from "./types";

export interface SearchHit {
  chapter: RecordedChapter;
  /** Índice do passo; null = a própria introdução do capítulo. */
  step: number | null;
  /** Âncora do trecho (para rolar até ele). */
  anchor: string;
  title: string;
  /** Trecho do texto em torno do primeiro termo encontrado. */
  snippet: string;
}

/** Minúsculas e sem acentos, para "conexao" achar "conexão". */
export const fold = (s: string): string => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Tira a marcação Markdown mais comum para o trecho ficar legível. */
const plain = (s: string): string => s.replace(/[*_`>#|]/g, "").replace(/\s+/g, " ").trim();

function snippetAround(text: string, terms: string[]): string {
  const t = plain(text);
  const f = fold(t);
  const at = Math.min(...terms.map((x) => f.indexOf(x)).filter((i) => i >= 0), Infinity);
  if (!Number.isFinite(at)) return t.slice(0, 120);
  const start = Math.max(0, at - 40);
  return (start > 0 ? "…" : "") + t.slice(start, start + 140) + (start + 140 < t.length ? "…" : "");
}

/**
 * Busca em todo o manual. Todos os termos precisam aparecer (E), sem diferenciar maiúsculas nem acentos.
 * Os resultados seguem a ordem do manual; `limit` evita listas enormes.
 */
export function searchManual(chapters: RecordedChapter[], query: string, limit = 30): SearchHit[] {
  const terms = fold(query).split(/\s+/).filter((t) => t.length >= 2);
  if (terms.length === 0) return [];
  const hits: SearchHit[] = [];
  const matches = (text: string) => { const f = fold(plain(text)); return terms.every((t) => f.includes(t)); };

  for (const c of chapters) {
    if (matches(`${c.title} ${c.intro}`)) {
      hits.push({ chapter: c, step: null, anchor: chapterAnchor(c), title: c.title, snippet: snippetAround(c.intro, terms) });
    }
    c.steps.forEach((s, i) => {
      const body = [s.title, s.text, ...s.legend, ...(s.notes ?? []).map((n) => n.text)].join(" ");
      if (matches(body)) {
        hits.push({ chapter: c, step: i, anchor: stepAnchor(c, i, s), title: `${c.number}.${i + 1} ${s.title}`, snippet: snippetAround(`${s.text} ${s.legend.join(" ")}`, terms) });
      }
    });
    if (hits.length >= limit) break;
  }
  return hits.slice(0, limit);
}
