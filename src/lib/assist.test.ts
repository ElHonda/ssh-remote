import { describe, expect, it } from "vitest";
import { decideComplete, decideKey, ghostSuffix, isCtrlSpace, type AssistContext, type KeyLike } from "./assist";

const key = (k: string, mods: Partial<KeyLike> = {}): KeyLike => ({ key: k, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, ...mods });
const ctx = (o: Partial<AssistContext> = {}): AssistContext => ({
  enabled: true, active: true, text: "echo", matches: ["echo dois", "echo um"], cycling: false, index: 0, upList: true, ...o,
});

describe("ghostSuffix", () => {
  it("mostra o complemento do mais recente quando não está escolhendo", () => {
    expect(ghostSuffix(ctx())).toBe(" dois");
  });
  it("durante a escolha mostra o item escolhido", () => {
    expect(ghostSuffix(ctx({ cycling: true, index: 1 }))).toBe(" um");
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

describe("→ aceita a sugestão", () => {
  it("envia só o que falta e encerra a escolha", () => {
    expect(decideKey(key("ArrowRight"), ctx())).toEqual({ consume: true, send: " dois", cycling: false, index: 0 });
  });
  it("aceita o item escolhido com ↑", () => {
    expect(decideKey(key("ArrowRight"), ctx({ cycling: true, index: 1 }))).toEqual({ consume: true, send: " um", cycling: false, index: 0 });
  });
  it("sem sugestão, → vai para o shell (move o cursor como sempre)", () => {
    expect(decideKey(key("ArrowRight"), ctx({ matches: [] })).consume).toBe(false);
    expect(decideKey(key("ArrowRight", { shiftKey: true }), ctx()).consume).toBe(false);
  });
});

describe("↑ / ↓ escolhem entre os comandos com o prefixo", () => {
  it("o primeiro ↑ escolhe o mais recente; os seguintes vão aos mais antigos, parando no último", () => {
    let d = decideKey(key("ArrowUp"), ctx());
    expect(d).toEqual({ consume: true, cycling: true, index: 0 });
    d = decideKey(key("ArrowUp"), ctx({ cycling: true, index: 0 }));
    expect(d).toEqual({ consume: true, cycling: true, index: 1 });
    d = decideKey(key("ArrowUp"), ctx({ cycling: true, index: 1 }));
    expect(d).toEqual({ consume: true, cycling: true, index: 1 }); // já é o mais antigo
  });

  it("↓ volta para os mais recentes e, no primeiro, sai da escolha", () => {
    expect(decideKey(key("ArrowDown"), ctx({ cycling: true, index: 1 }))).toEqual({ consume: true, cycling: true, index: 0 });
    expect(decideKey(key("ArrowDown"), ctx({ cycling: true, index: 0 }))).toEqual({ consume: true, cycling: false, index: 0 });
  });

  it("↓ fora da escolha vai para o shell", () => {
    expect(decideKey(key("ArrowDown"), ctx()).consume).toBe(false);
  });

  it("sem a prévia ligada (linha vazia) ou sem histórico, ↑ é do shell (o histórico dele)", () => {
    expect(decideKey(key("ArrowUp"), ctx({ text: "", upList: false })).consume).toBe(false);
    expect(decideKey(key("ArrowUp"), ctx({ matches: [] })).consume).toBe(false);
  });

  it("com a linha não confiável ou o assistente desligado, ↑ é do shell", () => {
    expect(decideKey(key("ArrowUp"), ctx({ active: false })).consume).toBe(false);
    expect(decideKey(key("ArrowUp"), ctx({ enabled: false })).consume).toBe(false);
  });
});

describe("Enter e Esc durante a escolha", () => {
  it("Enter executa o item escolhido (envia o complemento e o Enter)", () => {
    expect(decideKey(key("Enter"), ctx({ cycling: true, index: 1 }))).toEqual({ consume: true, send: " um\r", cycling: false, index: 0 });
  });
  it("Enter fora da escolha vai ao shell (a sugestão fantasma NÃO é executada sozinha)", () => {
    expect(decideKey(key("Enter"), ctx()).consume).toBe(false);
  });
  it("Esc cancela a escolha; sem escolha, Esc é do terminal", () => {
    expect(decideKey(key("Escape"), ctx({ cycling: true, index: 1 }))).toEqual({ consume: true, cycling: false, index: 0 });
    expect(decideKey(key("Escape"), ctx()).consume).toBe(false);
  });
});

describe("outras teclas", () => {
  it("digitar, Backspace ou Tab encerram a escolha e seguem para o shell", () => {
    for (const k of ["a", "Backspace", "Tab", "ArrowLeft", "Home"]) {
      expect(decideKey(key(k), ctx({ cycling: true, index: 1 })), k).toEqual({ consume: false, cycling: false, index: 0 });
    }
  });

  it("teclas modificadoras sozinhas não encerram a escolha", () => {
    for (const k of ["Shift", "Control", "Alt", "Meta"]) {
      expect(decideKey(key(k), ctx({ cycling: true, index: 1 })), k).toEqual({ consume: false, cycling: true, index: 1 });
    }
  });

  it("Ctrl/Alt/Cmd + tecla é do shell ou do app: encerra a escolha e nunca é interceptada", () => {
    for (const mods of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }]) {
      expect(decideKey(key("ArrowUp", mods), ctx({ cycling: true, index: 1 })), JSON.stringify(mods)).toEqual({ consume: false, cycling: false, index: 0 });
      expect(decideKey(key("ArrowRight", mods), ctx()).consume).toBe(false);
    }
  });

  it("Shift+↑ não é interceptado (seleção de texto em alguns terminais)", () => {
    expect(decideKey(key("ArrowUp", { shiftKey: true }), ctx()).consume).toBe(false);
  });

  it("um índice fora do limite é corrigido, não estoura", () => {
    expect(decideKey(key("ArrowUp"), ctx({ cycling: true, index: 99 })).index).toBe(1);
    expect(decideKey(key("ArrowDown"), ctx({ cycling: true, index: 99 })).index).toBe(0);
  });
});

describe("prévia: o ↑ do assistente", () => {
  const empty = (o: Partial<AssistContext> = {}) => ctx({ text: "", matches: ["ls -la", "pwd"], upList: true, ...o });
  it("desligada, o ↑ vai ao shell sempre, também com algo digitado (e → e a sugestão seguem)", () => {
    expect(decideKey(key("ArrowUp"), ctx({ upList: false })).consume).toBe(false);
    expect(decideKey(key("ArrowUp"), ctx({ upList: undefined })).consume).toBe(false);
    expect(decideKey(key("ArrowUp"), empty({ upList: false })).consume).toBe(false);
    expect(decideKey(key("ArrowRight"), ctx({ upList: false }))).toMatchObject({ consume: true, send: " dois" });
    expect(ghostSuffix(ctx({ upList: false }))).toBe(" dois");
  });
  it("ligada, com algo digitado, o ↑ abre a escolha", () => {
    expect(decideKey(key("ArrowUp"), ctx())).toMatchObject({ consume: true, cycling: true, index: 0 });
  });
  it("ligada, o ↑ abre a escolha pelo mais recente e continua com ↑/↓", () => {
    const a = decideKey(key("ArrowUp"), empty());
    expect(a).toMatchObject({ consume: true, cycling: true, index: 0 });
    expect(decideKey(key("ArrowUp"), empty({ cycling: true, index: 0 }))).toMatchObject({ consume: true, index: 1 });
    expect(decideKey(key("ArrowDown"), empty({ cycling: true, index: 1 }))).toMatchObject({ consume: true, index: 0 });
  });
  it("durante a escolha mostra o comando inteiro; Enter executa e Esc cancela", () => {
    expect(ghostSuffix(empty({ cycling: true, index: 1 }))).toBe("pwd");
    expect(decideKey(key("Enter"), empty({ cycling: true, index: 1 })).send).toBe("pwd\r");
    expect(decideKey(key("Escape"), empty({ cycling: true })).cycling).toBe(false);
  });
  it("sem a escolha aberta, as outras teclas e o ghost não agem na linha vazia", () => {
    expect(ghostSuffix(empty())).toBe("");
    for (const k of ["ArrowRight", "Enter", "Escape", "ArrowDown"]) expect(decideKey(key(k), empty()).consume).toBe(false);
  });
  it("sem histórico ou em linha não confiável, o ↑ vai ao shell", () => {
    expect(decideKey(key("ArrowUp"), empty({ matches: [] })).consume).toBe(false);
    expect(decideKey(key("ArrowUp"), empty({ active: false })).consume).toBe(false);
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

  it("teclas de edição e atalhos fecham a lista e passam", () => {
    for (const k of ["ArrowLeft", "Home", "End", "Delete"]) expect(dec(k), k).toMatchObject({ consume: false, close: true });
    expect(dec("c", {}, { ctrlKey: true })).toMatchObject({ consume: false, close: true });
    expect(dec("f", {}, { altKey: true })).toMatchObject({ consume: false, close: true });
  });

  it("Shift, Ctrl e Alt sozinhos não fecham", () => {
    for (const k of ["Shift", "Control", "Alt", "Meta"]) expect(dec(k), k).toMatchObject({ consume: false, close: false });
  });
});
