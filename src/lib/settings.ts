import type { CommandAssistMode, CommandScope, Settings, ThemePref } from "../types";
import { SCHEMES } from "./terminal-schemes";
import { isMouseMode } from "./terminal-mouse";

export const MIN_FONT_SIZE = 8;
export const MAX_FONT_SIZE = 32;

export const DEFAULT_SETTINGS: Settings = {
  confirm_close_session: true,
  theme: "dark",
  terminal_scheme: "auto",
  terminal_font_size: 13,
  terminal_mouse: "menu",
  command_assist: "saved",
  command_scope: "connection",
  command_up_list: false,
  command_sort: "recent",
  session_log: true,
  log_format: "text",
  log_dir: "",
};

const ASSIST_MODES: readonly CommandAssistMode[] = ["off", "session", "saved"];
const SCOPES: readonly CommandScope[] = ["connection", "global"];

const THEMES: readonly ThemePref[] = ["dark", "light", "system"];

/** Aceita o que veio do disco (qualquer coisa) e devolve preferências válidas, com padrões para o resto. */
export function normalizeSettings(raw: unknown): Settings {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const size = typeof r.terminal_font_size === "number" && Number.isFinite(r.terminal_font_size) ? Math.round(r.terminal_font_size) : DEFAULT_SETTINGS.terminal_font_size;
  return {
    confirm_close_session: typeof r.confirm_close_session === "boolean" ? r.confirm_close_session : DEFAULT_SETTINGS.confirm_close_session,
    theme: THEMES.includes(r.theme as ThemePref) ? (r.theme as ThemePref) : DEFAULT_SETTINGS.theme,
    terminal_scheme: r.terminal_scheme === "auto" || SCHEMES.some((s) => s.id === r.terminal_scheme) ? (r.terminal_scheme as string) : DEFAULT_SETTINGS.terminal_scheme,
    terminal_font_size: Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, size)),
    terminal_mouse: isMouseMode(r.terminal_mouse) ? r.terminal_mouse : DEFAULT_SETTINGS.terminal_mouse,
    command_assist: ASSIST_MODES.includes(r.command_assist as CommandAssistMode) ? (r.command_assist as CommandAssistMode) : DEFAULT_SETTINGS.command_assist,
    command_scope: SCOPES.includes(r.command_scope as CommandScope) ? (r.command_scope as CommandScope) : DEFAULT_SETTINGS.command_scope,
    command_sort: r.command_sort === "frequent" || r.command_sort === "recent" ? r.command_sort : DEFAULT_SETTINGS.command_sort,
    command_up_list: typeof r.command_up_list === "boolean" ? r.command_up_list : DEFAULT_SETTINGS.command_up_list,
    session_log: typeof r.session_log === "boolean" ? r.session_log : DEFAULT_SETTINGS.session_log,
    log_format: r.log_format === "raw" || r.log_format === "text" ? r.log_format : DEFAULT_SETTINGS.log_format,
    log_dir: typeof r.log_dir === "string" ? r.log_dir : DEFAULT_SETTINGS.log_dir,
  };
}
