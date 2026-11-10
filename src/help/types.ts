/** Formato dos dados do manual gerado (um arquivo JSON por capítulo em `docs/manual/data/`). */

export interface Note {
  kind: "dica" | "atencao";
  text: string;
}

export interface RecordedStep {
  title: string;
  /** Markdown. */
  text: string;
  notes?: Note[];
  /** Caminho relativo da imagem (ex.: `img/01-tela.png`). */
  image?: string;
  /** Legendas dos destaques numerados da imagem. */
  legend: string[];
}

export interface RecordedChapter {
  id: string;
  number: number;
  title: string;
  /** Markdown. */
  intro: string;
  steps: RecordedStep[];
}

/** Metadados da geração (`docs/manual/manifest.json`). */
export interface ManualManifest {
  appVersion: string;
  /** Impressão digital das fontes que influenciam as capturas (ver `docs/lib/fingerprint.ts`). */
  fingerprint: string;
  /** Resumo do conteúdo (HTML + imagens) que gerou o manual.pdf; evita regravar um PDF idêntico. */
  pdfSource?: string;
}
