import { marked } from "marked";
import type { RecordedChapter, RecordedStep } from "./types";

/** Escape para texto e atributos HTML (títulos vêm de código, mas podem ter &, < ou aspas). */
export const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export const slug = (s: string): string =>
  s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export const chapterAnchor = (c: RecordedChapter): string => `${c.number}-${slug(c.title)}`;
export const stepAnchor = (c: RecordedChapter, i: number, s: RecordedStep): string => `${c.number}-${i + 1}-${slug(s.title)}`;

export const NOTE_LABEL = { dica: "Dica", atencao: "Atenção" } as const;

const md = (s: string): string => marked.parse(s, { async: false }) as string;
const mdInline = (s: string): string => marked.parseInline(s, { async: false }) as string;

/**
 * HTML de um capítulo (título, introdução e passos). Único ponto que sabe como o manual vira HTML:
 * o manual estático (HTML/PDF) e o visualizador do aplicativo usam esta função, só trocam o CSS.
 * `imageUrl` converte o caminho da imagem nos dados (`img/…`) na URL a usar.
 */
export function chapterHtml(c: RecordedChapter, imageUrl: (path: string) => string): string {
  const parts: string[] = [];
  parts.push(`<section><h2 id="${chapterAnchor(c)}">${c.number}. ${esc(c.title)}</h2>${md(c.intro)}`);
  c.steps.forEach((s, i) => {
    parts.push(`<h3 id="${stepAnchor(c, i, s)}">${c.number}.${i + 1} ${esc(s.title)}</h3>${md(s.text)}`);
    // Figura e legenda ficam juntas (sem quebra de página entre elas no PDF).
    const fig = s.image ? `<figure><img src="${esc(imageUrl(s.image))}" alt="${esc(s.title)}" loading="lazy"></figure>` : "";
    const legend = s.legend.length ? `<ol class="legend">${s.legend.map((l) => `<li>${mdInline(l)}</li>`).join("")}</ol>` : "";
    if (fig || legend) parts.push(`<div class="shot">${fig}${legend}</div>`);
    for (const n of s.notes ?? []) parts.push(`<div class="note ${n.kind}"><strong>${NOTE_LABEL[n.kind]}:</strong> ${mdInline(n.text)}</div>`);
  });
  parts.push("</section>");
  return parts.join("\n");
}
