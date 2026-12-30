import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, MAX_FONT_SIZE, MIN_FONT_SIZE, normalizeSettings } from "./settings";
import { DEFAULT_SCHEME, SCHEMES, contrast, resolveScheme } from "./terminal-schemes";
import { appliedTheme, applyResolvedTheme, cacheTheme, decoratePopoutDocument, readCachedTheme, resolveTheme } from "./theme";
import { TOKEN_NAMES, counterpart } from "./themes";

const HEX = /^#[0-9a-f]{6}$/i;

describe("esquemas do terminal", () => {
  it("ids únicos, 16 cores ANSI + 4 de interface, todas em #rrggbb", () => {
    expect(new Set(SCHEMES.map((s) => s.id)).size).toBe(SCHEMES.length);
    for (const s of SCHEMES) {
      const values = Object.values(s.colors);
      expect(values, s.id).toHaveLength(20);
      for (const v of values) expect(v, `${s.id}: ${v}`).toMatch(HEX);
    }
  });

  it("texto legível: contraste do texto com o fundo >= 4 em todos os esquemas", () => {
    for (const s of SCHEMES) expect(contrast(s.colors.foreground, s.colors.background), s.id).toBeGreaterThanOrEqual(4);
  });

  it("cores de destaque (vermelho, verde, amarelo, azul) legíveis sobre o fundo (>= 2.5)", () => {
    for (const s of SCHEMES) {
      for (const k of ["red", "green", "yellow", "blue", "brightRed", "brightGreen", "brightYellow", "brightBlue"] as const) {
        expect(contrast(s.colors[k], s.colors.background), `${s.id}.${k}`).toBeGreaterThanOrEqual(2.5);
      }
    }
  });

  it("a seleção se distingue do fundo e o texto continua legível sobre ela", () => {
    for (const s of SCHEMES) {
      expect(s.colors.selectionBackground.toLowerCase(), s.id).not.toBe(s.colors.background.toLowerCase());
      expect(contrast(s.colors.foreground, s.colors.selectionBackground), s.id).toBeGreaterThanOrEqual(3);
    }
  });

  it("claros combinam com tema claro: o fundo dos esquemas 'light' é mais claro que o dos 'dark'", () => {
    const lum = (h: string) => contrast(h, "#000000");
    for (const l of SCHEMES.filter((s) => s.kind === "light")) for (const d of SCHEMES.filter((s) => s.kind === "dark")) {
      expect(lum(l.colors.background), `${l.id} vs ${d.id}`).toBeGreaterThan(lum(d.colors.background));
    }
  });

  it("'auto' e ids desconhecidos usam o padrão do tema; um id válido vence o tema", () => {
    expect(resolveScheme("auto", "dark").id).toBe(DEFAULT_SCHEME.dark);
    expect(resolveScheme("auto", "light").id).toBe(DEFAULT_SCHEME.light);
    expect(resolveScheme("nao-existe", "light").id).toBe(DEFAULT_SCHEME.light);
    expect(resolveScheme("dracula", "light").id).toBe("dracula");
    for (const id of Object.values(DEFAULT_SCHEME)) expect(SCHEMES.some((s) => s.id === id)).toBe(true);
  });
});

describe("normalizeSettings", () => {
  it("lixo ou vazio vira os padrões", () => {
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings("x")).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings({})).toEqual(DEFAULT_SETTINGS);
  });
  it("aceita valores válidos e rejeita os inválidos campo a campo", () => {
    const s = normalizeSettings({ theme: "light", terminal_scheme: "nord", terminal_font_size: 16, terminal_font_family: "Fira Code", confirm_close_session: false, terminal_mouse: "windows", command_assist: "session", command_scope: "global" });
    expect(s).toEqual({ theme: "light", custom_theme: null, terminal_scheme: "nord", terminal_font_size: 16, terminal_font_family: "Fira Code", confirm_close_session: false, terminal_mouse: "windows", terminal_clipboard: true, terminal_force_select: false, command_assist: "session", command_scope: "global", command_sort: "recent", session_log: true, log_format: "text", log_dir: "" });
    const bad = normalizeSettings({ theme: "roxo", terminal_scheme: "inexistente", terminal_font_size: "grande", terminal_font_family: "Comic Sans", confirm_close_session: "sim", terminal_mouse: "duplo-clique", command_assist: "tudo", command_scope: "galaxia" });
    expect(bad).toEqual(DEFAULT_SETTINGS);
  });
  it("programas de tela cheia: copiar ligado e selecionar desligado por padrão; só aceita booleanos", () => {
    expect(DEFAULT_SETTINGS.terminal_clipboard).toBe(true);
    expect(DEFAULT_SETTINGS.terminal_force_select).toBe(false);
    const s = normalizeSettings({ terminal_clipboard: false, terminal_force_select: true });
    expect([s.terminal_clipboard, s.terminal_force_select]).toEqual([false, true]);
    const bad = normalizeSettings({ terminal_clipboard: "nao", terminal_force_select: 1 });
    expect([bad.terminal_clipboard, bad.terminal_force_select]).toEqual([true, false]);
  });
  it("limita o tamanho da fonte e arredonda", () => {
    expect(normalizeSettings({ terminal_font_size: 1 }).terminal_font_size).toBe(MIN_FONT_SIZE);
    expect(normalizeSettings({ terminal_font_size: 999 }).terminal_font_size).toBe(MAX_FONT_SIZE);
    expect(normalizeSettings({ terminal_font_size: 13.6 }).terminal_font_size).toBe(14);
    expect(normalizeSettings({ terminal_font_size: Number.NaN }).terminal_font_size).toBe(DEFAULT_SETTINGS.terminal_font_size);
  });
  it("aceita famílias conhecidas e rejeita as demais", () => {
    expect(normalizeSettings({ terminal_font_family: "Consolas" }).terminal_font_family).toBe("Consolas");
    expect(normalizeSettings({ terminal_font_family: "inexistente" }).terminal_font_family).toBe(DEFAULT_SETTINGS.terminal_font_family);
  });
});

describe("tema", () => {
  it("'system' segue o sistema; os explícitos ignoram o sistema", () => {
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
    expect(resolveTheme("light", true)).toBe("light");
  });
  it("alternar parte do que está na tela e vira escolha explícita", () => {
    expect(counterpart("dark")).toBe("light");
    expect(counterpart("light")).toBe("dark");
  });
});

const fakeDoc = (withBox = true) => {
  const classes = new Set<string>(["dockview-theme-dark"]);
  const vars = new Map<string, string>();
  const box = { classList: { add: (...c: string[]) => c.forEach((x) => classes.add(x)), remove: (...c: string[]) => c.forEach((x) => classes.delete(x)) }, style: { setProperty: (k: string, v: string) => vars.set(k, v) } };
  const rootVars = new Map<string, string>();
  const doc = {
    documentElement: { dataset: {} as Record<string, string>, style: { setProperty: (k: string, v: string) => rootVars.set(k, v), removeProperty: (k: string) => rootVars.delete(k) } },
    getElementById: () => (withBox ? box : null),
  } as unknown as Document;
  return { doc, classes, vars, rootVars };
};
const fakeDocForTheme = () => fakeDoc(false);

describe("janela separada: tema e fundo do terminal", () => {
  it("põe o tema e o fundo/primeiro plano do esquema do terminal no contêiner", () => {
    const { doc, classes, vars } = fakeDoc();
    decoratePopoutDocument(doc, appliedTheme("light"), { background: "#112233", foreground: "#ddeeff" });
    expect(doc.documentElement.dataset.theme).toBe("light");
    expect([...classes].sort()).toEqual(["dockview-theme-light", "dockview-theme-sshr"]);
    expect(Object.fromEntries(vars)).toEqual({ "--term-bg": "#112233", "--term-fg": "#ddeeff" });
  });
  it("sem o esquema não mexe nas variáveis, e sem o contêiner só põe o tema", () => {
    const a = fakeDoc();
    decoratePopoutDocument(a.doc, appliedTheme("dark"));
    expect(a.vars.size).toBe(0);
    const b = fakeDoc(false);
    decoratePopoutDocument(b.doc, appliedTheme("dark"), { background: "#000000", foreground: "#ffffff" });
    expect(b.doc.documentElement.dataset.theme).toBe("dark");
  });
});

describe("aplicar o tema ao documento", () => {
  it("tema embutido do CSS: só tipo e id, sem variáveis inline", () => {
    const { doc, rootVars } = fakeDocForTheme();
    applyResolvedTheme(appliedTheme("dark"), doc);
    expect([doc.documentElement.dataset.theme, doc.documentElement.dataset.uiTheme]).toEqual(["dark", "dark"]);
    expect(rootVars.size).toBe(0);
  });
  it("tema derivado põe todos os tokens (e a janela separada recebe os mesmos)", () => {
    const { doc, rootVars } = fakeDocForTheme();
    applyResolvedTheme(appliedTheme("nord"), doc);
    expect(doc.documentElement.dataset.uiTheme).toBe("nord");
    expect([...rootVars.keys()].sort()).toEqual(TOKEN_NAMES.map((n) => `--${n}`).sort());
    expect(rootVars.get("--bg")).toBe("#2e3440");
    const pop = fakeDoc();
    decoratePopoutDocument(pop.doc, appliedTheme("nord"));
    expect(pop.rootVars.get("--bg")).toBe("#2e3440");
    expect([...pop.classes]).toContain("dockview-theme-dark");
  });
  it("trocar para um tema do CSS remove as variáveis do anterior", () => {
    const { doc, rootVars } = fakeDocForTheme();
    applyResolvedTheme(appliedTheme("nord"), doc);
    applyResolvedTheme(appliedTheme("light"), doc);
    expect(rootVars.size).toBe(0);
    expect(doc.documentElement.dataset.theme).toBe("light");
  });
});

describe("cache do tema (localStorage)", () => {
  const store = new Map<string, string>();
  const stub = () => vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
  afterEach(() => { vi.unstubAllGlobals(); store.clear(); });
  it("guarda e devolve o tema resolvido (com as variáveis)", () => {
    stub();
    const t = appliedTheme("dracula");
    cacheTheme(t);
    expect(readCachedTheme()).toEqual(t);
    cacheTheme(appliedTheme("light"));
    expect(readCachedTheme()).toEqual({ id: "light", kind: "light", tokens: null });
  });
  it("entende o cache antigo (só «dark» ou «light») e ignora lixo", () => {
    stub();
    store.set("sshr.theme", "light");
    expect(readCachedTheme()).toEqual({ id: "light", kind: "light", tokens: null });
    for (const bad of ["", "{", "[]", '{"id":"x","kind":"roxo"}', '{"id":3,"kind":"dark"}', JSON.stringify({ id: "x", kind: "dark", tokens: { bg: "red" } })]) {
      store.set("sshr.theme", bad);
      expect(readCachedTheme(), bad).toBeNull();
    }
  });
  it("recusa variáveis que não sejam cores (nada de texto livre vira CSS)", () => {
    stub();
    const t = appliedTheme("nord");
    store.set("sshr.theme", JSON.stringify({ ...t, tokens: { ...t.tokens, bg: "#000; background: url(x)" } }));
    expect(readCachedTheme()).toBeNull();
  });
  it("sem localStorage não quebra", () => {
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("bloqueado"); }, setItem: () => { throw new Error("bloqueado"); } });
    expect(readCachedTheme()).toBeNull();
    expect(() => cacheTheme(appliedTheme("dark"))).not.toThrow();
  });
});

describe("normalizeSettings: logs das sessões", () => {
  it("padrão ligado, legível e pasta padrão", () => {
    const s = normalizeSettings({});
    expect([s.session_log, s.log_format, s.log_dir]).toEqual([true, "text", ""]);
  });
  it("aceita o que é válido e ignora o resto", () => {
    expect(normalizeSettings({ session_log: false, log_format: "raw", log_dir: "D:\\logs" })).toMatchObject({ session_log: false, log_format: "raw", log_dir: "D:\\logs" });
    expect(normalizeSettings({ session_log: "sim", log_format: "xml", log_dir: 5 })).toMatchObject({ session_log: true, log_format: "text", log_dir: "" });
  });
});

describe("normalizeSettings: ordem das sugestões", () => {
  it("padrão mais recentes; aceita mais usados e ignora o resto", () => {
    expect(normalizeSettings({}).command_sort).toBe("recent");
    expect(normalizeSettings({ command_sort: "frequent" }).command_sort).toBe("frequent");
    expect(normalizeSettings({ command_sort: "alfabetica" }).command_sort).toBe("recent");
  });
});
