import { describe, expect, it } from "vitest";
import { MAX_OSC52_BYTES, MOUSE_REPORT_OFF, effectiveFlag, onlyMouseModes, parseOsc52 } from "./terminal-clipboard";

const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));

describe("parseOsc52", () => {
  it("grava o texto", () => {
    expect(parseOsc52(`c;${b64("ls -la")}`)).toEqual({ ok: true, text: "ls -la" });
  });
  it("aceita qualquer seleção (c, p, s, vazia)", () => {
    for (const pc of ["c", "p", "s", "", "cp"]) expect(parseOsc52(`${pc};${b64("x")}`)).toEqual({ ok: true, text: "x" });
  });
  it("UTF-8 chega intacto: acentos, CJK e emoji", () => {
    for (const t of ["ação não é opção", "日本語", "ok 🚀", "linha1\nlinha2\ttab"]) expect(parseOsc52(`c;${b64(t)}`)).toEqual({ ok: true, text: t });
  });
  it("o pedido de leitura nunca é atendido", () => {
    expect(parseOsc52("c;?")).toEqual({ ok: false, reason: "read" });
  });
  it("vazio, sem separador, base64 ruim e UTF-8 ruim são recusados", () => {
    expect(parseOsc52("c;")).toEqual({ ok: false, reason: "empty" });
    expect(parseOsc52("semponto")).toEqual({ ok: false, reason: "invalid" });
    expect(parseOsc52("c;@@@@")).toEqual({ ok: false, reason: "invalid" });
    expect(parseOsc52("c;a")).toEqual({ ok: false, reason: "invalid" });
    expect(parseOsc52("c;/w==")).toEqual({ ok: false, reason: "invalid" }); // 0xFF: UTF-8 inválido
  });
  it("recusa texto acima do limite, sem decodificar tudo", () => {
    const big = "A".repeat(MAX_OSC52_BYTES + 10);
    expect(parseOsc52(`c;${btoa(big)}`)).toEqual({ ok: false, reason: "too-large" });
    expect(parseOsc52(`c;${"A".repeat(2_000_000)}`)).toEqual({ ok: false, reason: "too-large" });
  });
  it("no limite exato ainda grava", () => {
    const r = parseOsc52(`c;${btoa("A".repeat(MAX_OSC52_BYTES))}`);
    expect(r.ok).toBe(true);
  });
});

describe("relato de mouse", () => {
  it("só modos de mouse", () => {
    expect(onlyMouseModes([1000])).toBe(true);
    expect(onlyMouseModes([1000, 1002, 1006])).toBe(true);
    expect(onlyMouseModes([[1003]])).toBe(true);
  });
  it("misturado com outro modo, ou vazio, não é interceptado", () => {
    expect(onlyMouseModes([1049, 1000])).toBe(false);
    expect(onlyMouseModes([25])).toBe(false);
    expect(onlyMouseModes([])).toBe(false);
  });
  it("a sequência de desligar cobre todos os modos", () => {
    for (const m of [1000, 1002, 1003, 1006]) expect(MOUSE_REPORT_OFF).toContain(`\x1b[?${m}l`);
  });
});

describe("effectiveFlag", () => {
  it("a conexão vence o global; ausente usa o global", () => {
    expect(effectiveFlag(false, true)).toBe(false);
    expect(effectiveFlag(true, false)).toBe(true);
    expect(effectiveFlag(null, true)).toBe(true);
    expect(effectiveFlag(undefined, false)).toBe(false);
  });
});
