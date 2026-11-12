import { describe, expect, it } from "vitest";
import { shouldBlockNativeMenu, type ClosestLike } from "./native-menu";

/** Elemento falso: `closest(sel)` responde verdadeiro se algum dos seletores informados está na cadeia. */
const el = (...matches: string[]): ClosestLike => ({
  closest: (selector: string) => (selector.split(",").map((s) => s.trim()).some((s) => matches.includes(s)) ? {} : null),
});

describe("shouldBlockNativeMenu", () => {
  it("bloqueia em qualquer lugar sem comportamento definido", () => {
    expect(shouldBlockNativeMenu(el())).toBe(true); // fundo, barra lateral, abas, rodapé, manual…
    expect(shouldBlockNativeMenu(null)).toBe(true);
    expect(shouldBlockNativeMenu(undefined)).toBe(true);
    expect(shouldBlockNativeMenu({} as ClosestLike)).toBe(true); // alvo que não é elemento (ex.: document)
  });

  it("deixa o menu de edição nos campos de texto", () => {
    expect(shouldBlockNativeMenu(el("input"))).toBe(false);
    expect(shouldBlockNativeMenu(el("textarea"))).toBe(false);
    expect(shouldBlockNativeMenu(el("[contenteditable=true]"))).toBe(false);
  });

  it("o terminal é bloqueado (tem menu próprio), inclusive o textarea escondido do xterm", () => {
    expect(shouldBlockNativeMenu(el(".xterm"))).toBe(true);
    expect(shouldBlockNativeMenu(el(".xterm", "textarea"))).toBe(true);
  });
});
