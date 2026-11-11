import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrast } from "./terminal-schemes";

const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

/** Variáveis `--nome: valor;` de um bloco que começa com `selector {`. */
function tokens(selector: string): Record<string, string> {
  const start = css.indexOf(selector + " {");
  expect(start, `bloco ${selector}`).toBeGreaterThanOrEqual(0);
  const body = css.slice(css.indexOf("{", start) + 1, css.indexOf("\n}", start));
  return Object.fromEntries([...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

const dark = tokens(":root");
const light = { ...dark, ...tokens(':root[data-theme="light"]') };

const hex = (t: Record<string, string>, k: string): string => {
  const v = t[k];
  expect(v, `token --${k}`).toMatch(/^#[0-9a-f]{6}$/i);
  return v;
};

describe.each([["escuro", dark], ["claro", light]] as const)("tema %s: contraste dos tokens", (_name, t) => {
  it("texto principal e secundário sobre os fundos", () => {
    for (const bg of ["bg", "surface", "elevated"]) {
      expect(contrast(hex(t, "fg"), hex(t, bg)), `fg/${bg}`).toBeGreaterThanOrEqual(7);
      expect(contrast(hex(t, "muted"), hex(t, bg)), `muted/${bg}`).toBeGreaterThanOrEqual(4.5);
    }
  });
  it("destaque (links, botão de ação) legível", () => {
    expect(contrast(hex(t, "accent"), hex(t, "surface")), "accent/surface").toBeGreaterThanOrEqual(3);
    expect(contrast(hex(t, "accent"), hex(t, "accent-bg")), "accent/accent-bg").toBeGreaterThanOrEqual(3);
    expect(contrast(hex(t, "on-accent"), hex(t, "accent")), "on-accent/accent").toBeGreaterThanOrEqual(4.5);
  });
  it("botões de perigo e de atenção legíveis", () => {
    expect(contrast(hex(t, "on-err"), hex(t, "err")), "on-err/err").toBeGreaterThanOrEqual(4.5);
    expect(contrast(hex(t, "on-warn"), hex(t, "warn")), "on-warn/warn").toBeGreaterThanOrEqual(4.5);
  });
  it("estados (ok, atenção, erro) legíveis sobre o próprio fundo", () => {
    expect(contrast(hex(t, "ok"), hex(t, "ok-bg")), "ok").toBeGreaterThanOrEqual(4.5);
    expect(contrast(hex(t, "warn"), hex(t, "warn-bg")), "warn").toBeGreaterThanOrEqual(4.5);
    expect(contrast(hex(t, "err-fg"), hex(t, "err-bg")), "badge").toBeGreaterThanOrEqual(4.5);
    expect(contrast(hex(t, "err-text"), hex(t, "surface")), "erro/surface").toBeGreaterThanOrEqual(4.5);
  });
});

describe("tema claro", () => {
  it("define todos os tokens que o escuro define (nada fica com a cor do outro tema)", () => {
    const own = tokens(':root[data-theme="light"]');
    const colorTokens = Object.keys(dark).filter((k) => k !== "radius");
    for (const k of colorTokens) expect(own, `--${k} falta no tema claro`).toHaveProperty(k);
  });
  it("é de fato mais claro que o escuro", () => {
    expect(contrast(hex(light, "bg"), "#000000")).toBeGreaterThan(contrast(hex(dark, "bg"), "#000000"));
  });
});

describe("cores fixas", () => {
  it("fora dos blocos de tokens, o CSS dos componentes não usa cores #hex fixas (só tokens)", () => {
    const outside = css
      .replace(/:root\s*\{[^}]*\}/, "")
      .replace(/:root\[data-theme="light"\]\s*\{[^}]*\}/, "");
    // Permitidas: realce do manual (laranja das legendas e notas) e overlays pretos (lightbox, sombra do swatch).
    const allowed = new Set(["#f59e0b", "#1f1300", "#10b981"]);
    const found = [...outside.matchAll(/#[0-9a-fA-F]{6}\b/g)].map((m) => m[0].toLowerCase()).filter((c) => !allowed.has(c));
    expect(found, `cores fixas fora dos tokens: ${found.join(", ")}`).toEqual([]);
  });
});
