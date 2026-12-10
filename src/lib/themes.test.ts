import { describe, expect, it } from "vitest";
import {
  BUILTIN_THEMES, CUSTOM_ID, DEFAULT_CUSTOM, TOKEN_NAMES, counterpart, deriveTokens, isThemePref, kindOf, mix, normalizeCustom,
  normalizeHex, resolveThemeId, setCustomTheme, setExternalThemes, swatchOf, themeVars, type ThemeKind, type ThemeSeed, type TokenSet,
} from "./themes";
import { contrast } from "./terminal-schemes";

/** Os mesmos limites que `theme-css.test.ts` exige dos temas embutidos no CSS. */
function expectLegible(t: TokenSet, label: string) {
  for (const bg of ["bg", "surface", "elevated"] as const) {
    expect(contrast(t.fg, t[bg]), `${label}: fg/${bg}`).toBeGreaterThanOrEqual(7);
    expect(contrast(t.muted, t[bg]), `${label}: muted/${bg}`).toBeGreaterThanOrEqual(4.5);
  }
  expect(contrast(t.accent, t.surface), `${label}: accent/surface`).toBeGreaterThanOrEqual(3);
  expect(contrast(t.accent, t["accent-bg"]), `${label}: accent/accent-bg`).toBeGreaterThanOrEqual(3);
  expect(contrast(t["on-accent"], t.accent), `${label}: on-accent/accent`).toBeGreaterThanOrEqual(4.5);
  expect(contrast(t["on-err"], t.err), `${label}: on-err/err`).toBeGreaterThanOrEqual(4.5);
  expect(contrast(t["on-warn"], t.warn), `${label}: on-warn/warn`).toBeGreaterThanOrEqual(4.5);
  expect(contrast(t.ok, t["ok-bg"]), `${label}: ok`).toBeGreaterThanOrEqual(4.5);
  expect(contrast(t.warn, t["warn-bg"]), `${label}: warn`).toBeGreaterThanOrEqual(4.5);
  expect(contrast(t["err-fg"], t["err-bg"]), `${label}: err-fg`).toBeGreaterThanOrEqual(4.5);
  expect(contrast(t["err-text"], t.surface), `${label}: err-text`).toBeGreaterThanOrEqual(4.5);
}

describe("temas embutidos", () => {
  it("ids únicos e tipos válidos; só dark e light vêm do CSS", () => {
    expect(new Set(BUILTIN_THEMES.map((t) => t.id)).size).toBe(BUILTIN_THEMES.length);
    for (const t of BUILTIN_THEMES) {
      expect(["dark", "light"]).toContain(t.kind);
      if (t.id !== "dark" && t.id !== "light") expect(t.seed, t.id).toBeDefined();
    }
  });
  it.each(BUILTIN_THEMES.filter((t) => t.seed).map((t) => [t.id, t.kind, t.seed] as const))(
    "%s: define todos os tokens, em cores válidas, e fica legível",
    (id, kind, seed) => {
      const { tokens } = deriveTokens(kind, seed as ThemeSeed);
      for (const name of TOKEN_NAMES) expect(tokens[name], `${id}: --${name}`).toBeTruthy();
      for (const name of TOKEN_NAMES.filter((n) => !["scrim", "shadow", "drag-over"].includes(n))) expect(tokens[name], `${id}: --${name}`).toMatch(/^#[0-9a-f]{6}$/);
      expectLegible(tokens, id);
    },
  );
  it("um tema claro tem fundo mais claro que um escuro", () => {
    const l = deriveTokens("light", BUILTIN_THEMES.find((t) => t.id === "github-light")!.seed!).tokens.bg;
    const d = deriveTokens("dark", BUILTIN_THEMES.find((t) => t.id === "nord")!.seed!).tokens.bg;
    expect(contrast(l, "#000000")).toBeGreaterThan(contrast(d, "#000000"));
  });
});

describe("deriveTokens: legibilidade garantida", () => {
  const cases: [ThemeKind, ThemeSeed][] = [
    ["dark", { bg: "#000000", fg: "#222222", accent: "#111111" }], // texto e destaque quase invisíveis
    ["dark", { bg: "#ffffff", fg: "#ffffff", accent: "#ffffff" }], // «escuro» com fundo branco
    ["light", { bg: "#ffffff", fg: "#eeeeee", accent: "#fafafa" }],
    ["light", { bg: "#000000", fg: "#000000", accent: "#000000" }],
    ["dark", { bg: "#ff00ff", fg: "#00ff00", accent: "#ffff00" }], // cores berrantes
    ["light", { bg: "#808080", fg: "#7f7f7f", accent: "#808080" }], // meio-tom sem contraste
  ];
  it.each(cases)("%s %o fica legível e conta o que corrigiu", (kind, seed) => {
    const { tokens, adjusted } = deriveTokens(kind, seed);
    expectLegible(tokens, JSON.stringify(seed));
    expect(adjusted.length).toBeGreaterThan(0);
  });
  it("cores que já servem não são alteradas", () => {
    const seed = { bg: "#0a0f1c", fg: "#e6edf7", accent: "#4f9dff" };
    const { tokens, adjusted } = deriveTokens("dark", seed);
    expect(adjusted).toEqual([]);
    expect(tokens.fg).toBe(seed.fg);
    expect(tokens.accent).toBe(seed.accent);
  });
  it("sobrescritas válidas são respeitadas", () => {
    const { tokens } = deriveTokens("dark", { bg: "#101010", fg: "#f0f0f0", accent: "#4f9dff", surface: "#181818", folder: "#ff8800" });
    expect(tokens.surface).toBe("#181818");
    expect(tokens.folder).toBe("#ff8800");
  });
});

describe("cores", () => {
  it("normaliza #rgb e #rrggbb e recusa o resto", () => {
    expect(normalizeHex("#ABC")).toBe("#aabbcc");
    expect(normalizeHex(" #1A2b3C ")).toBe("#1a2b3c");
    for (const bad of ["", "abc", "#12", "#12345", "#gggggg", "red", "rgb(1,2,3)", "url(x)", "#fff; background:red", 12, null]) expect(normalizeHex(bad), String(bad)).toBeNull();
  });
  it("mistura", () => {
    expect(mix("#000000", "#ffffff", 0.5)).toBe("#808080");
    expect(mix("#102030", "#102030", 0.7)).toBe("#102030");
  });
});

describe("pares, resolução e preferências", () => {
  it("o par da família; sem família vai ao SSH Remote do outro tipo", () => {
    expect(counterpart("solarized-dark")).toBe("solarized-light");
    expect(counterpart("solarized-light")).toBe("solarized-dark");
    expect(counterpart("dark")).toBe("light");
    expect(counterpart("light")).toBe("dark");
    expect(counterpart("nord")).toBe("light");
    expect(counterpart("github-light")).toBe("dark");
    expect(counterpart("gruvbox-dark")).toBe("light"); // a família só tem a versão escura
    expect(counterpart(CUSTOM_ID)).toBe("light"); // o personalizado padrão é escuro
  });
  it("o tipo de cada tema", () => {
    expect(kindOf("nord")).toBe("dark");
    expect(kindOf("github-light")).toBe("light");
    expect(kindOf("nao-existe")).toBe("dark");
  });
  it("«sistema» vira o SSH Remote; tema que sumiu cai no padrão", () => {
    expect(resolveThemeId("system", true)).toBe("dark");
    expect(resolveThemeId("system", false)).toBe("light");
    expect(resolveThemeId("nord", false)).toBe("nord");
    expect(resolveThemeId("ext:sumiu", false)).toBe("light");
  });
  it("preferências aceitas: embutidos, system, custom e ext: bem formado", () => {
    for (const ok of ["dark", "light", "system", "custom", "nord", "ext:tokyo-night", "ext:a1"]) expect(isThemePref(ok), ok).toBe(true);
    for (const bad of ["", "roxo", "ext:", "ext:Maiuscula", "ext:com espaço", "ext:" + "a".repeat(80), "EXT:x", null, 3]) expect(isThemePref(bad), String(bad)).toBe(false);
  });
});

describe("temas externos e personalizado", () => {
  it("externos registrados entram no catálogo e geram tokens legíveis", () => {
    setExternalThemes([{ id: "ext:tokyo", label: "Tokyo", kind: "dark", seed: { bg: "#1a1b26", fg: "#c0caf5", accent: "#7aa2f7" } }, { id: "invalido", label: "x", kind: "dark", seed: { bg: "#000000", fg: "#ffffff", accent: "#ffffff" } }]);
    expect(kindOf("ext:tokyo")).toBe("dark");
    expect(resolveThemeId("ext:tokyo", true)).toBe("ext:tokyo");
    expect(resolveThemeId("invalido", true)).toBe("dark"); // id fora do padrão ext: é descartado
    expectLegible(themeVars("ext:tokyo")!.tokens, "ext:tokyo");
    setExternalThemes([]);
    expect(resolveThemeId("ext:tokyo", true)).toBe("dark");
  });
  it("o personalizado usa as cores escolhidas e sempre fica legível", () => {
    setCustomTheme({ kind: "light", bg: "#fffbe6", fg: "#d0d0d0", accent: "#fffbe6" });
    expect(kindOf(CUSTOM_ID)).toBe("light");
    const v = themeVars(CUSTOM_ID)!;
    expectLegible(v.tokens, "custom");
    expect(v.adjusted.length).toBeGreaterThan(0);
    setCustomTheme(null);
    expect(themeVars(CUSTOM_ID)!.tokens.bg).toBe(DEFAULT_CUSTOM.bg);
  });
  it("dark e light vêm do CSS (sem variáveis); a amostra existe para todos", () => {
    expect(themeVars("dark")).toBeNull();
    expect(themeVars("light")).toBeNull();
    for (const t of BUILTIN_THEMES) expect(swatchOf(t.id).bg, t.id).toMatch(/^#[0-9a-f]{6}$/);
  });
  it("normaliza o tema personalizado lido do disco", () => {
    expect(normalizeCustom({ kind: "dark", bg: "#ABC", fg: "#fff", accent: "#123456" })).toEqual({ kind: "dark", bg: "#aabbcc", fg: "#ffffff", accent: "#123456" });
    for (const bad of [null, 3, {}, { kind: "roxo", bg: "#000", fg: "#fff", accent: "#fff" }, { kind: "dark", bg: "red", fg: "#fff", accent: "#fff" }, { kind: "dark", bg: "#000", fg: "#fff" }]) expect(normalizeCustom(bad)).toBeNull();
  });
});
