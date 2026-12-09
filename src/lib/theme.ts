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

export function applyTheme(theme: ResolvedTheme, doc: Document = document): void {
  doc.documentElement.dataset.theme = theme;
}

/**
 * O dockview só copia para a janela separada a classe do tema que ele conhece; a nossa
 * (`dockview-theme-sshr`, com as cores do app) fica de fora. Aplica as classes ao contêiner da janela
 * separada e o tema ao <html> dela. Sem o contêiner ainda (a página não terminou de carregar), não faz nada.
 */
export function decoratePopoutDocument(doc: Document, theme: ResolvedTheme, term?: { background: string; foreground: string }): void {
  doc.documentElement.dataset.theme = theme;
  const box = doc.getElementById("dv-popout-window");
  if (!box) return;
  box.classList.remove("dockview-theme-dark", "dockview-theme-light");
  box.classList.add("dockview-theme-sshr", `dockview-theme-${theme}`);
  // O fundo do grupo acompanha o esquema do terminal (a janela separada não está dentro de `.dock-body`, que define as variáveis).
  if (term) { box.style.setProperty("--term-bg", term.background); box.style.setProperty("--term-fg", term.foreground); }
}

/** Alterna entre escuro e claro a partir do que está sendo exibido agora (nunca volta a "system"). */
export const toggledTheme = (current: ResolvedTheme): ThemePref => (current === "dark" ? "light" : "dark");
