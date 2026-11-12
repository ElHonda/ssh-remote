import { describe, expect, it } from "vitest";
import { copiesOnSelect, effectiveMouseMode, isMouseMode, MOUSE_MODES, rightClickAction } from "./terminal-mouse";

const ctx = (hasSelection: boolean, shift = false) => ({ hasSelection, shift });

describe("rightClickAction", () => {
  it("menu: sempre abre o menu, com ou sem seleção", () => {
    expect(rightClickAction("menu", ctx(false))).toBe("menu");
    expect(rightClickAction("menu", ctx(true))).toBe("menu");
  });

  it("estilo mRemoteNG/PuTTY: o botão direito cola, haja seleção ou não", () => {
    expect(rightClickAction("putty", ctx(false))).toBe("paste");
    expect(rightClickAction("putty", ctx(true))).toBe("paste");
  });

  it("estilo Windows Terminal: copia com seleção, cola sem", () => {
    expect(rightClickAction("windows", ctx(true))).toBe("copy");
    expect(rightClickAction("windows", ctx(false))).toBe("paste");
  });

  it("Shift + botão direito abre o menu completo em qualquer modo", () => {
    for (const mode of ["menu", "putty", "windows"] as const) {
      for (const sel of [true, false]) expect(rightClickAction(mode, ctx(sel, true)), `${mode}/${sel}`).toBe("menu");
    }
  });
});

describe("copiesOnSelect / modos", () => {
  it("só o estilo PuTTY copia ao selecionar", () => {
    expect(copiesOnSelect("putty")).toBe(true);
    expect(copiesOnSelect("menu")).toBe(false);
    expect(copiesOnSelect("windows")).toBe(false);
  });

  it("os três modos têm texto de ajuda e o padrão é o primeiro (o menu atual)", () => {
    expect(MOUSE_MODES.map((m) => m.id)).toEqual(["menu", "putty", "windows"]);
    for (const m of MOUSE_MODES) expect(m.hint.length).toBeGreaterThan(10);
  });

  it("isMouseMode reconhece só os modos válidos", () => {
    expect(isMouseMode("putty")).toBe(true);
    expect(isMouseMode("Menu")).toBe(false);
    expect(isMouseMode(undefined)).toBe(false);
    expect(isMouseMode(3)).toBe(false);
  });
});

describe("effectiveMouseMode", () => {
  it("a conexão com escolha própria vence a global; sem escolha, vale a global", () => {
    expect(effectiveMouseMode("putty", "menu")).toBe("putty");
    expect(effectiveMouseMode("windows", "putty")).toBe("windows");
    expect(effectiveMouseMode("menu", "putty")).toBe("menu"); // "menu" próprio também é uma escolha
    expect(effectiveMouseMode(null, "putty")).toBe("putty");
    expect(effectiveMouseMode(undefined, "windows")).toBe("windows");
  });

  it("valor inválido ou de uma versão futura cai na global", () => {
    for (const bad of ["", "Menu", "duplo-clique", 3, {}, []]) expect(effectiveMouseMode(bad, "putty")).toBe("putty");
  });
});
