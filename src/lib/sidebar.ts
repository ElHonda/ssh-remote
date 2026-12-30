/** Barra lateral: aberta (árvore completa) ou mínima (faixa de ícones). A escolha é do computador, não das conexões. */
const KEY = "sshr.sidebar.min";

/** Como a barra ficou da última vez (aberta, se nunca se escolheu). */
export function lastSidebarMin(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function rememberSidebarMin(min: boolean): void {
  try { localStorage.setItem(KEY, min ? "1" : "0"); } catch { /* sem armazenamento: só não lembra */ }
}

/** Atraso para abrir a árvore ao passar o mouse na faixa mínima: evita abrir só por atravessar a faixa. */
export const PEEK_OPEN_DELAY_MS = 250;
/** Atraso para fechar a sobreposição quando o mouse sai: dá tempo de voltar sem piscar. */
export const PEEK_CLOSE_DELAY_MS = 350;
