/**
 * Atalhos de teclado do app. Ficam em Ctrl+Shift+… (como nos terminais gráficos) para não tomar as
 * teclas que programas de terminal usam (Ctrl+C, Ctrl+D, Ctrl+W, Ctrl+F…). Os globais são tratados
 * antes do xterm, em fase de captura.
 */
export type ShortcutId =
  | "search" | "duplicate" | "close" | "nextTab" | "prevTab" | "focusSidebar" | "newConnection" | "preferences" | "broadcast" | "snippets" | "toggleSidebar";

export interface ShortcutInfo {
  id: ShortcutId;
  /** Como aparece na interface e no manual. */
  keys: string;
  label: string;
}

export const SHORTCUTS: readonly ShortcutInfo[] = [
  { id: "search", keys: "Ctrl+Shift+F", label: "Buscar no terminal" },
  { id: "duplicate", keys: "Ctrl+Shift+D", label: "Duplicar a sessão" },
  { id: "close", keys: "Ctrl+Shift+W", label: "Fechar a aba" },
  { id: "nextTab", keys: "Ctrl+Tab", label: "Próxima aba" },
  { id: "prevTab", keys: "Ctrl+Shift+Tab", label: "Aba anterior" },
  { id: "focusSidebar", keys: "Ctrl+Shift+L", label: "Ir para a busca da barra lateral" },
  { id: "toggleSidebar", keys: "Ctrl+Shift+E", label: "Barra lateral mínima ou aberta" },
  { id: "newConnection", keys: "Ctrl+Shift+N", label: "Nova conexão" },
  { id: "snippets", keys: "Ctrl+Shift+P", label: "Snippets (comandos salvos)" },
  { id: "broadcast", keys: "Ctrl+Shift+B", label: "Transmitir a digitação para várias sessões" },
  { id: "preferences", keys: "Ctrl+,", label: "Preferências" },
];

export const shortcutKeys = (id: ShortcutId): string => SHORTCUTS.find((s) => s.id === id)!.keys;

/** Só o que o reconhecimento precisa de um KeyboardEvent (facilita o teste). */
export interface KeyLike {
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/** Qual atalho do app o evento representa (ou null). Usa `code`, que não depende do layout do teclado. */
export function shortcutFor(e: KeyLike): ShortcutId | null {
  const mod = e.ctrlKey || e.metaKey;
  if (!mod || e.altKey) return null;
  if (e.code === "Tab") return e.shiftKey ? "prevTab" : "nextTab";
  if (e.code === "Comma" && !e.shiftKey) return "preferences";
  if (!e.shiftKey) return null;
  switch (e.code) {
    case "KeyF": return "search";
    case "KeyD": return "duplicate";
    case "KeyW": return "close";
    case "KeyL": return "focusSidebar";
    case "KeyE": return "toggleSidebar";
    case "KeyN": return "newConnection";
    case "KeyB": return "broadcast";
    case "KeyP": return "snippets";
    default: return null;
  }
}

/** Vizinho circular: `step` = +1 (próxima) ou -1 (anterior). */
export function cycle<T>(items: readonly T[], current: T | undefined, step: 1 | -1): T | undefined {
  if (items.length === 0) return undefined;
  const i = current === undefined ? -1 : items.indexOf(current);
  if (i < 0) return step === 1 ? items[0] : items[items.length - 1];
  return items[(i + step + items.length) % items.length];
}
