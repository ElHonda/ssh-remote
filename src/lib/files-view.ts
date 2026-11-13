/** Visão do painel de arquivos: lista simples (uma conexão) ou dois painéis (estilo WinSCP). */
export type FilesMode = "simple" | "dual";

export const isFilesMode = (v: unknown): v is FilesMode => v === "simple" || v === "dual";

const KEY = "sshr.files.mode";

/** A visão usada da última vez (para abrir o próximo painel do mesmo jeito). */
export function lastFilesMode(): FilesMode {
  try {
    const v = localStorage.getItem(KEY);
    return isFilesMode(v) ? v : "simple";
  } catch {
    return "simple";
  }
}

export function rememberFilesMode(mode: FilesMode): void {
  try { localStorage.setItem(KEY, mode); } catch { /* sem armazenamento: só não lembra */ }
}
