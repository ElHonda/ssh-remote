import type { ThemePref } from "../types";

export type ResolvedTheme = "dark" | "light";

/** O tema efetivo: "system" segue a preferência do sistema operacional. */
export const resolveTheme = (pref: ThemePref, systemPrefersDark: boolean): ResolvedTheme =>
  pref === "system" ? (systemPrefersDark ? "dark" : "light") : pref;

const KEY = "sshr.theme";

/**
 * O tema vem do backend (assíncrono). Para não piscar o tema errado ao abrir, a última escolha fica
 * também no localStorage, lido antes de renderizar. É só um cache: o backend continua sendo a fonte.
 */
export function readCachedTheme(): ResolvedTheme | null {
  try {
    const v = localStorage.getItem(KEY);
    return v === "dark" || v === "light" ? v : null;
  } catch {
    return null;
  }
}

export function cacheTheme(theme: ResolvedTheme): void {
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    /* sem storage (janela privada, dados bloqueados): só perde o cache */
  }
}

export function applyTheme(theme: ResolvedTheme): void {
  document.documentElement.dataset.theme = theme;
}

/** Alterna entre escuro e claro a partir do que está sendo exibido agora (nunca volta a "system"). */
export const toggledTheme = (current: ResolvedTheme): ThemePref => (current === "dark" ? "light" : "dark");
