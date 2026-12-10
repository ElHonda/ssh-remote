import type { ThemePref } from "../types";
import { TOKEN_NAMES, kindOf, resolveThemeId, themeVars, type ThemeKind, type TokenSet } from "./themes";

export type ResolvedTheme = ThemeKind;

/** O tipo (claro/escuro) do tema efetivo: «system» segue o sistema operacional. */
export const resolveTheme = (pref: ThemePref, systemPrefersDark: boolean): ResolvedTheme => kindOf(resolveThemeId(pref, systemPrefersDark));

export { resolveThemeId };

/** Um tema pronto para aplicar: id, tipo e as variáveis CSS por cima do `styles.css` (`null` = o CSS base já serve). */
export interface AppliedTheme {
  id: string;
  kind: ThemeKind;
  tokens: TokenSet | null;
}

export function appliedTheme(id: string): AppliedTheme {
  const v = themeVars(id);
  return { id, kind: v?.kind ?? kindOf(id), tokens: v?.tokens ?? null };
}

const KEY = "sshr.theme";
const COLOR = /^(?:#[0-9a-f]{6}|rgba\(\d{1,3}, \d{1,3}, \d{1,3}, (?:0|1|0?\.\d+)\))$/;

/** Valida variáveis lidas do cache: todas presentes e só cores (nada de texto livre vira CSS). */
function validTokens(raw: unknown): TokenSet | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const name of TOKEN_NAMES) {
    const v = r[name];
    if (typeof v !== "string" || !COLOR.test(v)) return null;
    out[name] = v;
  }
  return out as TokenSet;
}

/**
 * O tema vem do backend (assíncrono). Para não piscar o tema errado ao abrir, a última escolha, já resolvida
 * (id, tipo e variáveis), fica também no localStorage, lida antes de renderizar. É só um cache: o backend
 * continua sendo a fonte.
 */
export function readCachedTheme(): AppliedTheme | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw === "dark" || raw === "light") return { id: raw, kind: raw, tokens: null }; // cache de versões antigas
    const o = JSON.parse(raw ?? "") as Record<string, unknown>;
    if ((o.kind !== "dark" && o.kind !== "light") || typeof o.id !== "string") return null;
    const tokens = o.tokens === null || o.tokens === undefined ? null : validTokens(o.tokens);
    if (o.tokens && !tokens) return null;
    return { id: o.id, kind: o.kind, tokens };
  } catch {
    return null;
  }
}

export function cacheTheme(t: AppliedTheme): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(t));
  } catch {
    /* sem storage (janela privada, dados bloqueados): só perde o cache */
  }
}

/** Aplica ao `<html>`: tipo, id e as variáveis do tema (as de um tema anterior saem). */
export function applyResolvedTheme(t: AppliedTheme, doc: Document = document): void {
  const el = doc.documentElement;
  el.dataset.theme = t.kind;
  el.dataset.uiTheme = t.id;
  for (const name of TOKEN_NAMES) {
    if (t.tokens) el.style.setProperty(`--${name}`, t.tokens[name]);
    else el.style.removeProperty(`--${name}`);
  }
}

export function applyTheme(id: string, doc: Document = document): AppliedTheme {
  const t = appliedTheme(id);
  applyResolvedTheme(t, doc);
  return t;
}

/**
 * O dockview só copia para a janela separada a classe do tema que ele conhece; a nossa
 * (`dockview-theme-sshr`, com as cores do app) fica de fora. Aplica as classes ao contêiner da janela
 * separada e o tema ao <html> dela. Sem o contêiner ainda (a página não terminou de carregar), não faz nada.
 */
export function decoratePopoutDocument(doc: Document, theme: AppliedTheme, term?: { background: string; foreground: string }): void {
  applyResolvedTheme(theme, doc);
  const box = doc.getElementById("dv-popout-window");
  if (!box) return;
  box.classList.remove("dockview-theme-dark", "dockview-theme-light");
  box.classList.add("dockview-theme-sshr", `dockview-theme-${theme.kind}`);
  // O fundo do grupo acompanha o esquema do terminal (a janela separada não está dentro de `.dock-body`, que define as variáveis).
  if (term) { box.style.setProperty("--term-bg", term.background); box.style.setProperty("--term-fg", term.foreground); }
}
