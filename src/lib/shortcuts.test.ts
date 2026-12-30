import { describe, expect, it } from "vitest";
import { SHORTCUTS, cycle, shortcutFor, type KeyLike } from "./shortcuts";

const key = (code: string, mods: Partial<KeyLike> = {}): KeyLike => ({ code, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods });
const ctrl = (code: string, mods: Partial<KeyLike> = {}) => key(code, { ctrlKey: true, ...mods });

describe("shortcutFor", () => {
  it("reconhece cada atalho da tabela", () => {
    expect(shortcutFor(ctrl("KeyF", { shiftKey: true }))).toBe("search");
    expect(shortcutFor(ctrl("KeyD", { shiftKey: true }))).toBe("duplicate");
    expect(shortcutFor(ctrl("KeyW", { shiftKey: true }))).toBe("close");
    expect(shortcutFor(ctrl("Tab"))).toBe("nextTab");
    expect(shortcutFor(ctrl("Tab", { shiftKey: true }))).toBe("prevTab");
    expect(shortcutFor(ctrl("KeyL", { shiftKey: true }))).toBe("focusSidebar");
    expect(shortcutFor(ctrl("KeyN", { shiftKey: true }))).toBe("newConnection");
    expect(shortcutFor(ctrl("KeyB", { shiftKey: true }))).toBe("broadcast");
    expect(shortcutFor(ctrl("KeyP", { shiftKey: true }))).toBe("snippets");
    expect(shortcutFor(ctrl("KeyE", { shiftKey: true }))).toBe("toggleSidebar");
    expect(shortcutFor(ctrl("Comma"))).toBe("preferences");
  });

  it("não toma as teclas dos programas de terminal (Ctrl+C, Ctrl+D, Ctrl+W, Ctrl+F, Ctrl+L, Ctrl+N…)", () => {
    for (const code of ["KeyC", "KeyD", "KeyW", "KeyF", "KeyL", "KeyN", "KeyB", "KeyP", "KeyA", "KeyE", "KeyR", "KeyZ", "KeyU", "KeyK"]) {
      expect(shortcutFor(ctrl(code)), `Ctrl+${code}`).toBeNull();
    }
  });

  it("exige Ctrl (ou Cmd): a letra sozinha e Shift+letra passam para o terminal", () => {
    expect(shortcutFor(key("KeyF"))).toBeNull();
    expect(shortcutFor(key("KeyF", { shiftKey: true }))).toBeNull();
    expect(shortcutFor(key("Tab"))).toBeNull();
    expect(shortcutFor(key("Comma"))).toBeNull();
  });

  it("Alt junto desqualifica (Ctrl+Alt+Shift+F é de outro programa) e Cmd vale como Ctrl", () => {
    expect(shortcutFor(ctrl("KeyF", { shiftKey: true, altKey: true }))).toBeNull();
    expect(shortcutFor(key("KeyF", { metaKey: true, shiftKey: true }))).toBe("search");
  });

  it("Ctrl+Shift+vírgula não é Preferências", () => {
    expect(shortcutFor(ctrl("Comma", { shiftKey: true }))).toBeNull();
  });

  it("todo atalho da tabela é alcançável e nenhum se repete", () => {
    expect(new Set(SHORTCUTS.map((s) => s.keys)).size).toBe(SHORTCUTS.length);
    expect(new Set(SHORTCUTS.map((s) => s.id)).size).toBe(SHORTCUTS.length);
  });
});

describe("cycle", () => {
  it("anda em círculo nos dois sentidos", () => {
    expect(cycle(["a", "b", "c"], "a", 1)).toBe("b");
    expect(cycle(["a", "b", "c"], "c", 1)).toBe("a");
    expect(cycle(["a", "b", "c"], "a", -1)).toBe("c");
    expect(cycle(["a", "b", "c"], "b", -1)).toBe("a");
  });
  it("sem item atual: a primeira (para frente) ou a última (para trás); lista vazia, nada", () => {
    expect(cycle(["a", "b"], undefined, 1)).toBe("a");
    expect(cycle(["a", "b"], undefined, -1)).toBe("b");
    expect(cycle(["a", "b"], "x", 1)).toBe("a");
    expect(cycle([], "a", 1)).toBeUndefined();
  });
  it("uma aba só: continua nela", () => {
    expect(cycle(["a"], "a", 1)).toBe("a");
    expect(cycle(["a"], "a", -1)).toBe("a");
  });
});
