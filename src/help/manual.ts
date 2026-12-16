import type { ManualManifest, RecordedChapter } from "./types";

export interface Manual {
  chapters: RecordedChapter[];
  /** URL de uma imagem do manual a partir do caminho nos dados (`img/01-x.png`); "" se não existir. */
  imageUrl: (path: string) => string;
  manifest: ManualManifest | null;
}

const base = (p: string): string => p.slice(p.lastIndexOf("/") + 1);

/**
 * Monta o manual a partir do que o Vite embute (`import.meta.glob`): capítulos em JSON, imagens por
 * URL e o manifesto. Separado do `glob` para ser testável sem o Vite.
 */
export function buildManual(
  chapterFiles: Record<string, RecordedChapter>,
  imageFiles: Record<string, string>,
  manifestFiles: Record<string, ManualManifest>,
): Manual {
  const chapters = Object.values(chapterFiles).sort((a, b) => a.number - b.number);
  const byName = new Map(Object.entries(imageFiles).map(([p, url]) => [base(p), url]));
  return {
    chapters,
    imageUrl: (path) => byName.get(base(path)) ?? "",
    manifest: Object.values(manifestFiles)[0] ?? null,
  };
}

/** Capítulo pelo id (ex.: "heranca"). */
export const findChapter = (m: Manual, id: string | undefined): RecordedChapter | undefined =>
  id ? m.chapters.find((c) => c.id === id) : undefined;

/**
 * Linha do «Sobre» sobre o manual embutido. A versão do manual só aparece quando difere da do app
 * (o CI estampa a versão depois de gerar o manual), avisando que mudanças novas podem não estar descritas.
 */
export function manualNote(manual: Manual, appVersion: string): string {
  if (!manual.chapters.length) return "O manual ainda não foi gerado.";
  const base = `Manual embutido: ${manual.chapters.length} capítulos`;
  const v = manual.manifest?.appVersion;
  if (!v || v === appVersion) return `${base}.`;
  return `${base}, escrito para a versão ${v} (mudanças de versões mais novas podem não estar descritas).`;
}
