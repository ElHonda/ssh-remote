import { contrast } from "./terminal-schemes";

/** Tipo do tema: decide `color-scheme`, o dockview e o esquema «Automático» do terminal. */
export type ThemeKind = "dark" | "light";

/** Cores que definem um tema; o resto dos tokens é derivado delas (e sempre fica legível). */
export interface ThemeSeed {
  bg: string;
  fg: string;
  accent: string;
  /** Sobrescritas opcionais (o que não vier é derivado). */
  surface?: string;
  elevated?: string;
  hover?: string;
  line?: string;
  muted?: string;
  ok?: string;
  err?: string;
  warn?: string;
  folder?: string;
}

export interface ThemeDef {
  id: string;
  label: string;
  kind: ThemeKind;
  /** Temas da mesma família (ex.: Solarized escuro/claro) formam o par do botão sol/lua. */
  family?: string;
  /** `dark` e `light` do SSH Remote vêm do CSS (`styles.css`); os demais, de `seed`. */
  seed?: ThemeSeed;
  /** Veio de um arquivo da pasta de temas. */
  external?: boolean;
}

/** Os tokens CSS que um tema define (todos, sempre). */
export const TOKEN_NAMES = [
  "bg", "surface", "elevated", "hover", "line", "fg", "muted", "accent", "accent-bg", "ok", "err", "warn",
  "on-accent", "on-err", "on-warn", "ok-bg", "ok-line", "warn-bg", "warn-line", "err-bg", "err-fg", "err-line",
  "err-text", "info-line", "folder", "scrim", "shadow", "drag-over",
] as const;
export type TokenName = (typeof TOKEN_NAMES)[number];
export type TokenSet = Record<TokenName, string>;

// ---------- cores ----------

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/** `#rgb` ou `#rrggbb` → `#rrggbb` minúsculo; null se não for uma cor. */
export function normalizeHex(v: unknown): string | null {
  if (typeof v !== "string" || !HEX.test(v.trim())) return null;
  const h = v.trim().toLowerCase();
  return h.length === 4 ? `#${h[1]}${h[1]}${h[2]}${h[2]}${h[3]}${h[3]}` : h;
}

const rgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
const toHex = (c: number[]): string => `#${c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("")}`;

/** Mistura `a` (peso 1-t) com `b` (peso t). */
export function mix(a: string, b: string, t: number): string {
  const [x, y] = [rgb(a), rgb(b)];
  return toHex(x.map((v, i) => v * (1 - t) + y[i] * t));
}

const rgba = (hex: string, alpha: number): string => `rgba(${rgb(hex).join(", ")}, ${alpha})`;

/** Aproxima `color` de `toward` até todos os `bgs` terem contraste ≥ `min` (a cor volta igual se já serve). */
function ensure(color: string, bgs: string[], min: number, toward: string): string {
  for (let t = 0; t <= 1.0001; t += 0.04) {
    const c = mix(color, toward, Math.min(t, 1));
    if (bgs.every((b) => contrast(c, b) >= min)) return c;
  }
  return toward;
}

/** Preto ou branco, o que tiver mais contraste com `bg` (texto sobre botões coloridos). */
const readableOn = (bg: string, dark = "#04101f", light = "#ffffff"): string => (contrast(dark, bg) >= contrast(light, bg) ? dark : light);

const DEFAULTS = {
  dark: { ok: "#34d399", err: "#f87171", warn: "#fbbf24", folder: "#e3b341" },
  light: { ok: "#047857", err: "#dc2626", warn: "#b45309", folder: "#b7791f" },
} as const;

export interface DerivedTheme {
  tokens: TokenSet;
  /** O tipo efetivo: vem da luminância do fundo (um «escuro» com fundo branco, na prática, é claro). */
  kind: ThemeKind;
  /** O que foi corrigido para o tema ficar legível (vazio = as cores originais já serviam). */
  adjusted: string[];
}

/**
 * Gera **todos** os tokens de um tema a partir de `bg`, `fg` e `accent` (e sobrescritas opcionais).
 * Garante os mesmos contrastes mínimos dos temas embutidos: se as cores pedidas não servirem, aproxima
 * `fg`/`muted`/`accent`/estados do extremo claro ou escuro e diz o que mudou em `adjusted`.
 */
export function deriveTokens(declared: ThemeKind, seed: ThemeSeed): DerivedTheme {
  const adjusted: string[] = [];
  const note = (name: string, before: string, after: string) => { if (before !== after && !adjusted.includes(name)) adjusted.push(name); return after; };

  // O fundo precisa deixar espaço para um texto de contraste alto (com a folga das superfícies derivadas): num meio-tom
  // sem saída, aproxima do extremo do tipo pedido. O tipo efetivo vem do fundo resultante.
  const toward = declared === "dark" ? "#000000" : "#ffffff";
  let bg = seed.bg;
  for (let t = 0; t <= 1.0001; t += 0.04) {
    bg = mix(seed.bg, toward, Math.min(t, 1));
    if (Math.max(contrast("#ffffff", bg), contrast("#000000", bg)) >= 9) break;
  }
  note("bg", seed.bg, bg);
  const kind: ThemeKind = contrast("#ffffff", bg) >= contrast("#000000", bg) ? "dark" : "light";
  if (kind !== declared) adjusted.push("tipo");
  const dark = kind === "dark";
  const d = DEFAULTS[kind];

  const surface = seed.surface ?? (dark ? mix(bg, "#ffffff", 0.04) : mix(bg, "#ffffff", 0.7));
  const elevated = seed.elevated ?? (dark ? mix(bg, "#ffffff", 0.08) : mix(bg, "#ffffff", 0.85));
  const bgs = [bg, surface, elevated];
  const extreme = dark ? "#ffffff" : "#000000";

  const fg = note("fg", seed.fg, ensure(seed.fg, bgs, 7, extreme));
  const muted = seed.muted
    ? note("muted", seed.muted, ensure(seed.muted, bgs, 4.5, fg))
    : ensure(mix(fg, bg, 0.4), bgs, 4.5, fg);

  const accentBg = mix(bg, seed.accent, dark ? 0.22 : 0.14);
  const accent = note("accent", seed.accent, ensure(seed.accent, [surface, accentBg], 3, fg));
  const hover = seed.hover ?? mix(bg, seed.accent, dark ? 0.16 : 0.1);
  const line = seed.line ?? mix(bg, fg, dark ? 0.14 : 0.15);

  const okBase = seed.ok ?? d.ok, warnBase = seed.warn ?? d.warn, errBase = seed.err ?? d.err;
  const okBg = mix(bg, okBase, dark ? 0.14 : 0.16);
  const warnBg = mix(bg, warnBase, dark ? 0.14 : 0.18);
  const errBg = mix(bg, errBase, dark ? 0.35 : 0.15);
  // Só conta como «ajuste» o que o autor do tema escolheu; as cores de estado padrão se acertam em silêncio.
  const ok = seed.ok ? note("ok", okBase, ensure(okBase, [okBg], 4.5, fg)) : ensure(okBase, [okBg], 4.5, fg);
  const warn = seed.warn ? note("warn", warnBase, ensure(warnBase, [warnBg], 4.5, fg)) : ensure(warnBase, [warnBg], 4.5, fg);
  const errFg = ensure(dark ? mix(errBase, "#ffffff", 0.6) : mix(errBase, "#000000", 0.45), [errBg], 4.5, fg);
  const errText = ensure(mix(errBase, fg, 0.3), [surface, bg], 4.5, fg);

  const tokens: TokenSet = {
    bg, surface, elevated, hover, line, fg, muted, accent,
    "accent-bg": accentBg,
    ok, err: errBase, warn,
    "on-accent": readableOn(accent),
    "on-err": readableOn(errBase, "#1a0505"),
    "on-warn": readableOn(warn, "#231a02"),
    "ok-bg": okBg, "ok-line": mix(bg, okBase, 0.35),
    "warn-bg": warnBg, "warn-line": mix(bg, warnBase, 0.35),
    "err-bg": errBg, "err-fg": errFg, "err-line": mix(bg, errBase, dark ? 0.35 : 0.3),
    "err-text": errText,
    "info-line": mix(bg, accent, 0.3),
    folder: seed.folder ?? d.folder,
    scrim: dark ? rgba(mix(bg, "#000000", 0.6), 0.66) : rgba(mix(fg, bg, 0.1), 0.4),
    shadow: dark ? "rgba(0, 0, 0, 0.5)" : "rgba(20, 30, 60, 0.22)",
    "drag-over": rgba(accent, dark ? 0.18 : 0.14),
  };
  return { tokens, kind, adjusted };
}

// ---------- catálogo embutido ----------

/** Os temas embutidos. `dark` e `light` (SSH Remote) vêm do CSS; os outros são derivados das cores abaixo. */
export const BUILTIN_THEMES: readonly ThemeDef[] = [
  { id: "dark", label: "SSH Remote (escuro)", kind: "dark", family: "sshr" },
  { id: "light", label: "SSH Remote (claro)", kind: "light", family: "sshr" },
  { id: "dracula", label: "Dracula", kind: "dark", seed: { bg: "#282a36", fg: "#f8f8f2", accent: "#bd93f9", ok: "#50fa7b", err: "#ff5555", warn: "#f1fa8c", folder: "#ffb86c" } },
  { id: "nord", label: "Nord", kind: "dark", seed: { bg: "#2e3440", fg: "#eceff4", accent: "#88c0d0", ok: "#a3be8c", err: "#bf616a", warn: "#ebcb8b", folder: "#ebcb8b" } },
  { id: "gruvbox-dark", label: "Gruvbox (escuro)", kind: "dark", family: "gruvbox", seed: { bg: "#282828", fg: "#ebdbb2", accent: "#83a598", ok: "#b8bb26", err: "#fb4934", warn: "#fabd2f", folder: "#fabd2f" } },
  { id: "one-dark", label: "One Dark", kind: "dark", seed: { bg: "#282c34", fg: "#abb2bf", accent: "#61afef", ok: "#98c379", err: "#e06c75", warn: "#e5c07b", folder: "#e5c07b" } },
  { id: "monokai", label: "Monokai", kind: "dark", seed: { bg: "#272822", fg: "#f8f8f2", accent: "#66d9ef", ok: "#a6e22e", err: "#f92672", warn: "#e6db74", folder: "#fd971f" } },
  { id: "solarized-dark", label: "Solarized (escuro)", kind: "dark", family: "solarized", seed: { bg: "#002b36", fg: "#93a1a1", accent: "#268bd2", ok: "#859900", err: "#dc322f", warn: "#b58900", folder: "#b58900" } },
  { id: "solarized-light", label: "Solarized (claro)", kind: "light", family: "solarized", seed: { bg: "#fdf6e3", fg: "#073642", accent: "#268bd2", ok: "#859900", err: "#dc322f", warn: "#b58900", folder: "#b58900" } },
  { id: "github-light", label: "GitHub (claro)", kind: "light", seed: { bg: "#f6f8fa", fg: "#1f2328", accent: "#0969da", ok: "#1a7f37", err: "#cf222e", warn: "#9a6700", folder: "#9a6700" } },
];

export const CUSTOM_ID = "custom";
const EXT_ID = /^ext:[a-z0-9][a-z0-9-]{0,63}$/;

const derivedCache = new WeakMap<ThemeSeed, DerivedTheme>();

/** Temas vindos de arquivos (registrados ao abrir o app e ao importar). */
let externals: ThemeDef[] = [];

export function setExternalThemes(list: readonly ThemeDef[]): void {
  externals = list.filter((t) => EXT_ID.test(t.id) && t.seed).map((t) => ({ ...t, external: true }));
}
export const externalThemes = (): readonly ThemeDef[] => externals;

/** O tema personalizado atual (cores escolhidas em Preferências). */
export interface CustomTheme { kind: ThemeKind; bg: string; fg: string; accent: string }
let custom: CustomTheme | null = null;
export function setCustomTheme(c: CustomTheme | null): void { custom = c; }
export const customTheme = (): CustomTheme | null => custom;

export const DEFAULT_CUSTOM: CustomTheme = { kind: "dark", bg: "#1a1b26", fg: "#c0caf5", accent: "#7aa2f7" };

export function allThemes(): ThemeDef[] {
  return [...BUILTIN_THEMES, ...externals];
}

/** O id é de um tema que existe (embutido, externo carregado, ou `custom`)? */
export function themeExists(id: string): boolean {
  return id === CUSTOM_ID || allThemes().some((t) => t.id === id);
}

/** `id` de preferência válido de se guardar (mesmo que o tema externo ainda não tenha sido carregado). */
export const isThemePref = (v: unknown): v is string =>
  v === "system" || v === CUSTOM_ID || (typeof v === "string" && (BUILTIN_THEMES.some((t) => t.id === v) || EXT_ID.test(v)));

/** Tipo (claro/escuro) de um tema; desconhecido → escuro. */
export function kindOf(id: string): ThemeKind {
  const v = themeVars(id);
  if (v) return v.kind;
  return allThemes().find((t) => t.id === id)?.kind ?? "dark";
}

/** O par do botão sol/lua: a outra versão da família ou, sem ela, o SSH Remote do outro tipo. */
export function counterpart(id: string): string {
  const cur = allThemes().find((t) => t.id === id);
  const other: ThemeKind = kindOf(id) === "dark" ? "light" : "dark";
  if (cur?.family) {
    const mate = BUILTIN_THEMES.find((t) => t.family === cur.family && t.kind === other);
    if (mate) return mate.id;
  }
  return other === "dark" ? "dark" : "light";
}

/** O id que vale agora: «system» vira o SSH Remote escuro/claro; um tema que sumiu volta ao padrão do sistema/escuro. */
export function resolveThemeId(pref: string, systemPrefersDark: boolean): string {
  if (pref === "system") return systemPrefersDark ? "dark" : "light";
  return themeExists(pref) ? pref : systemPrefersDark ? "dark" : "light";
}

/**
 * Variáveis CSS que o tema aplica por cima do CSS base (`null` = o próprio `styles.css` já serve: SSH Remote
 * escuro/claro). Todo valor é uma cor validada: o app nunca aplica texto livre de um arquivo de tema.
 */
export function themeVars(id: string): DerivedTheme | null {
  if (id === CUSTOM_ID) {
    const c = custom ?? DEFAULT_CUSTOM;
    return deriveTokens(c.kind, { bg: c.bg, fg: c.fg, accent: c.accent });
  }
  const t = allThemes().find((x) => x.id === id);
  if (!t?.seed) return null;
  let d = derivedCache.get(t.seed);
  if (!d) { d = deriveTokens(t.kind, t.seed); derivedCache.set(t.seed, d); }
  return d;
}

/** Amostra para o cartão do tema nas Preferências: fundo, painel, destaque e texto. */
export function swatchOf(id: string): { bg: string; surface: string; accent: string; fg: string } {
  const v = themeVars(id);
  if (v) return { bg: v.tokens.bg, surface: v.tokens.surface, accent: v.tokens.accent, fg: v.tokens.fg };
  return id === "light"
    ? { bg: "#f3f5fa", surface: "#ffffff", accent: "#2563eb", fg: "#1a2233" }
    : { bg: "#0a0f1c", surface: "#0f1626", accent: "#4f9dff", fg: "#e6edf7" };
}

/** Valida um valor lido do disco (tema personalizado): ignora o que não for completo e válido. */
export function normalizeCustom(raw: unknown): CustomTheme | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const [bg, fg, accent] = [normalizeHex(r.bg), normalizeHex(r.fg), normalizeHex(r.accent)];
  if ((r.kind !== "dark" && r.kind !== "light") || !bg || !fg || !accent) return null;
  return { kind: r.kind, bg, fg, accent };
}
