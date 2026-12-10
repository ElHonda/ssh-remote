import { api } from "./api";
import { contrast, setExternalSchemes, type TerminalScheme } from "./terminal-schemes";
import { setExternalThemes, type ThemeDef, type ThemeKind } from "./themes";

/** Espelha `themes::ExternalTheme` do backend (formato `ssh-remote-theme`). */
export interface ExternalThemeData {
  name: string;
  author?: string | null;
  kind: ThemeKind;
  ui: {
    bg: string; fg: string; accent: string;
    surface?: string | null; elevated?: string | null; hover?: string | null; line?: string | null; muted?: string | null;
    ok?: string | null; err?: string | null; warn?: string | null; folder?: string | null;
  };
  terminal?: TerminalScheme["colors"] | null;
}

export interface ThemeEntry { id: string; file: string; theme: ExternalThemeData }
export interface ThemeFileError { file: string; message: string }
export interface ThemeListing { dir: string; themes: ThemeEntry[]; errors: ThemeFileError[] }
export interface ThemeImportResult { imported: ThemeEntry[]; warnings: string[] }

const opt = (v: string | null | undefined): string | undefined => (v ? v : undefined);

/** Tema da interface de um arquivo: só as cores; o `deriveTokens` completa o resto e garante a legibilidade. */
export function toThemeDef(e: ThemeEntry): ThemeDef {
  const u = e.theme.ui;
  return {
    id: e.id, label: e.theme.name, kind: e.theme.kind, external: true,
    seed: {
      bg: u.bg, fg: u.fg, accent: u.accent,
      surface: opt(u.surface), elevated: opt(u.elevated), hover: opt(u.hover), line: opt(u.line), muted: opt(u.muted),
      ok: opt(u.ok), err: opt(u.err), warn: opt(u.warn), folder: opt(u.folder),
    },
  };
}

/** Esquema do terminal de um arquivo (só se ele trouxe as 16 cores); o id é o mesmo do tema. */
export function toScheme(e: ThemeEntry): TerminalScheme | null {
  const t = e.theme.terminal;
  if (!t) return null;
  return {
    id: e.id, label: `${e.theme.name} (externo)`,
    kind: contrast("#ffffff", t.background) >= contrast("#000000", t.background) ? "dark" : "light",
    colors: t,
  };
}

// Revisão: sobe sempre que a lista de temas externos muda (a interface e o terminal se refazem).
let revision = 0;
const listeners = new Set<() => void>();
export const themesRevision = (): number => revision;
export function subscribeThemes(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

let last: ThemeListing = { dir: "", themes: [], errors: [] };
export const lastThemeListing = (): ThemeListing => last;

/** Lê a pasta de temas e registra os temas e os esquemas de terminal. Falha ao ler = nenhum tema externo. */
export async function reloadExternalThemes(): Promise<ThemeListing> {
  try {
    last = await api.themesList();
  } catch {
    last = { dir: "", themes: [], errors: [] };
  }
  setExternalThemes(last.themes.map(toThemeDef));
  setExternalSchemes(last.themes.map(toScheme).filter((s): s is TerminalScheme => s !== null));
  revision++;
  listeners.forEach((l) => l());
  return last;
}
