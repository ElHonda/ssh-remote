import type { CommandAssistMode, CommandScope, Settings } from "../types";
import { isThemePref, normalizeCustom } from "./themes";
import { isSchemeId } from "./terminal-schemes";
import { isMouseMode } from "./terminal-mouse";

export const MIN_FONT_SIZE = 8;
export const MAX_FONT_SIZE = 32;

/** Famílias tipográficas do terminal (lista curta embutida). */
export const FONT_FAMILIES = [
  { id: "JetBrains Mono", label: "JetBrains Mono", stack: '"JetBrains Mono", "Fira Code", "DejaVu Sans Mono", Menlo, Consolas, monospace' },
  { id: "Fira Code", label: "Fira Code", stack: '"Fira Code", "JetBrains Mono", "DejaVu Sans Mono", Menlo, Consolas, monospace' },
  { id: "Cascadia Code", label: "Cascadia Code", stack: '"Cascadia Code", "Cascadia Mono", Consolas, "DejaVu Sans Mono", monospace' },
  { id: "Consolas", label: "Consolas", stack: 'Consolas, "DejaVu Sans Mono", "Courier New", monospace' },
  { id: "DejaVu Sans Mono", label: "DejaVu Sans Mono", stack: '"DejaVu Sans Mono", Menlo, Consolas, monospace' },
  { id: "monospace", label: "Monospace (sistema)", stack: "monospace" },
] as const;

export type FontFamilyId = (typeof FONT_FAMILIES)[number]["id"];

export function fontStack(id: string | undefined): string {
  return FONT_FAMILIES.find((f) => f.id === id)?.stack ?? FONT_FAMILIES[0].stack;
}

export const DEFAULT_SETTINGS: Settings = {
  confirm_close_session: true,
  theme: "dark",
  custom_theme: null,
  terminal_scheme: "auto",
  terminal_font_size: 13,
  terminal_font_family: "JetBrains Mono",
  terminal_mouse: "menu",
  terminal_clipboard: true,
  terminal_force_select: false,
  command_assist: "saved",
  command_scope: "connection",
  command_sort: "recent",
  session_log: true,
  log_format: "text",
  log_dir: "",
};

const ASSIST_MODES: readonly CommandAssistMode[] = ["off", "session", "saved"];
const SCOPES: readonly CommandScope[] = ["connection", "global"];

/** Aceita o que veio do disco (qualquer coisa) e devolve preferências válidas, com padrões para o resto. */
export function normalizeSettings(raw: unknown): Settings {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const size = typeof r.terminal_font_size === "number" && Number.isFinite(r.terminal_font_size) ? Math.round(r.terminal_font_size) : DEFAULT_SETTINGS.terminal_font_size;
  return {
    confirm_close_session: typeof r.confirm_close_session === "boolean" ? r.confirm_close_session : DEFAULT_SETTINGS.confirm_close_session,
    theme: isThemePref(r.theme) ? r.theme : DEFAULT_SETTINGS.theme,
    custom_theme: normalizeCustom(r.custom_theme),
    terminal_scheme: isSchemeId(r.terminal_scheme) ? r.terminal_scheme : DEFAULT_SETTINGS.terminal_scheme,
    terminal_font_size: Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, size)),
    terminal_font_family: FONT_FAMILIES.some((f) => f.id === r.terminal_font_family) ? (r.terminal_font_family as string) : DEFAULT_SETTINGS.terminal_font_family,
    terminal_mouse: isMouseMode(r.terminal_mouse) ? r.terminal_mouse : DEFAULT_SETTINGS.terminal_mouse,
    terminal_clipboard: typeof r.terminal_clipboard === "boolean" ? r.terminal_clipboard : DEFAULT_SETTINGS.terminal_clipboard,
    terminal_force_select: typeof r.terminal_force_select === "boolean" ? r.terminal_force_select : DEFAULT_SETTINGS.terminal_force_select,
    command_assist: ASSIST_MODES.includes(r.command_assist as CommandAssistMode) ? (r.command_assist as CommandAssistMode) : DEFAULT_SETTINGS.command_assist,
    command_scope: SCOPES.includes(r.command_scope as CommandScope) ? (r.command_scope as CommandScope) : DEFAULT_SETTINGS.command_scope,
    command_sort: r.command_sort === "frequent" || r.command_sort === "recent" ? r.command_sort : DEFAULT_SETTINGS.command_sort,
    session_log: typeof r.session_log === "boolean" ? r.session_log : DEFAULT_SETTINGS.session_log,
    log_format: r.log_format === "raw" || r.log_format === "text" ? r.log_format : DEFAULT_SETTINGS.log_format,
    log_dir: typeof r.log_dir === "string" ? r.log_dir : DEFAULT_SETTINGS.log_dir,
  };
}
