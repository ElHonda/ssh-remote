import { describe, expect, it } from "vitest";
import { decideComplete, decideKey, ghostSuffix, isCtrlSpace, type AssistContext, type KeyLike } from "./assist";

const key = (k: string, mods: Partial<KeyLike> = {}): KeyLike => ({ key: k, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, ...mods });
const ctx = (o: Partial<AssistContext> = {}): AssistContext => ({
  enabled: true, active: true, text: "echo", matches: ["echo dois", "echo um"], ...o,
});

describe("ghostSuffix", () => {
  it("mostra o complemento do primeiro candidato", () => {
    expect(ghostSuffix(ctx())).toBe(" dois");
  });
  it("nada quando desligado, linha não confiável, texto vazio ou sem histórico", () => {
    expect(ghostSuffix(ctx({ enabled: false }))).toBe("");
    expect(ghostSuffix(ctx({ active: false }))).toBe("");
    expect(ghostSuffix(ctx({ text: "" }))).toBe("");
    expect(ghostSuffix(ctx({ matches: [] }))).toBe("");
  });
  it("não sugere algo que não continua o texto (histórico desatualizado em relação à linha)", () => {
    expect(ghostSuffix(ctx({ text: "ls", matches: ["echo x"] }))).toBe("");
  });
});

describe("→ aceita o texto cinza; o resto é do terminal", () => {
  it("envia só o que falta", () => {
    expect(decideKey(key("ArrowRight"), ctx())).toEqual({ consume: true, send: " dois" });
  });
  it("sem sugestão, → vai para o shell (move o cursor como sempre)", () => {
    expect(decideKey(key("ArrowRight"), ctx({ matches: [] })).consume).toBe(false);
    expect(decideKey(key("ArrowRight"), ctx({ text: "" })).consume).toBe(false);
    expect(decideKey(key("ArrowRight"), ctx({ active: false })).consume).toBe(false);
    expect(decideKey(key("ArrowRight"), ctx({ enabled: false })).consume).toBe(false);
  });
  it("com Shift, Ctrl, Alt ou Cmd, → não é interceptado", () => {
    for (const m of ["shiftKey", "ctrlKey", "altKey", "metaKey"] as const) expect(decideKey(key("ArrowRight", { [m]: true }), ctx()).consume, m).toBe(false);
  });
  it("↑, ↓, Enter, Esc, Tab, Backspace e letras NUNCA são interceptados (o ↑ é do histórico do próprio shell)", () => {
    for (const k of ["ArrowUp", "ArrowDown", "ArrowLeft", "Enter", "Escape", "Tab", "Backspace", "a", "Home", "End"]) {
      expect(decideKey(key(k), ctx()).consume, k).toBe(false);
    }
  });
});

describe("Ctrl+Espaço (autocompletar)", () => {
  const st = (o: Partial<import("./assist").CompleteState> = {}) => ({ items: ["git status", "git stash", "git show"], index: 0, text: "git s", ...o });
  const dec = (k: string, o = {}, mods: Partial<KeyLike> = {}) => decideComplete(key(k, mods), st(o));

  it("reconhece só Ctrl+Espaço puro", () => {
    expect(isCtrlSpace(key(" ", { ctrlKey: true }))).toBe(true);
    expect(isCtrlSpace(key(" "))).toBe(false);
    expect(isCtrlSpace(key(" ", { ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(isCtrlSpace(key(" ", { ctrlKey: true, altKey: true }))).toBe(false);
    expect(isCtrlSpace(key("a", { ctrlKey: true }))).toBe(false);
  });

  it("com a lista aberta, Ctrl+Espaço alterna o modo", () => {
    expect(dec(" ", {}, { ctrlKey: true })).toMatchObject({ consume: true, close: false, toggleSort: true, index: 0 });
  });

  it("↑ ↓ e PageUp/PageDown escolhem sem passar dos limites", () => {
    expect(dec("ArrowDown")).toMatchObject({ consume: true, index: 1 });
    expect(dec("ArrowDown", { index: 2 })).toMatchObject({ index: 2 });
    expect(dec("ArrowUp", { index: 1 })).toMatchObject({ consume: true, index: 0 });
    expect(dec("ArrowUp")).toMatchObject({ consume: true, index: 0 });
    expect(dec("PageDown")).toMatchObject({ index: 2 });
    expect(dec("PageUp", { index: 2 })).toMatchObject({ index: 0 });
  });

  it("Enter, Tab e → completam (só o que falta, sem executar) e fecham", () => {
    for (const k of ["Enter", "Tab", "ArrowRight"]) {
      expect(dec(k, { index: 1 }), k).toMatchObject({ consume: true, close: true, send: "tash" });
      expect(dec(k, { index: 1 }).send).not.toContain("\r");
    }
  });

  it("com a linha vazia completa o comando inteiro", () => {
    expect(dec("Enter", { text: "", items: ["ls -la"] })).toMatchObject({ send: "ls -la", close: true });
  });

  it("um item que não continua o texto não envia nada (lista desatualizada)", () => {
    const d = dec("Enter", { items: ["ls"] });
    expect(d).toMatchObject({ consume: true, close: true });
    expect(d).not.toHaveProperty("send");
  });

  it("Esc fecha e consome", () => {
    expect(dec("Escape")).toMatchObject({ consume: true, close: true });
  });

  it("letras e Backspace seguem para o shell com a lista aberta (ela se refina)", () => {
    expect(dec("t")).toMatchObject({ consume: false, close: false });
    expect(dec("T", {}, { shiftKey: true })).toMatchObject({ consume: false, close: false });
    expect(dec("Backspace")).toMatchObject({ consume: false, close: false });
  });

  it("Delete esquece o comando escolhido e mantém a lista aberta", () => {
    expect(dec("Delete")).toMatchObject({ consume: true, close: false, remove: true });
  });

  it("teclas de edição e atalhos fecham a lista e passam", () => {
    for (const k of ["ArrowLeft", "Home", "End"]) expect(dec(k), k).toMatchObject({ consume: false, close: true });
    expect(dec("c", {}, { ctrlKey: true })).toMatchObject({ consume: false, close: true });
    expect(dec("f", {}, { altKey: true })).toMatchObject({ consume: false, close: true });
  });

  it("Shift, Ctrl e Alt sozinhos não fecham", () => {
    for (const k of ["Shift", "Control", "Alt", "Meta"]) expect(dec(k), k).toMatchObject({ consume: false, close: false });
  });
});
