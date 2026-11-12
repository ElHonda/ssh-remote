import { describe, expect, it } from "vitest";
import { decideKey, ghostSuffix, type AssistContext, type KeyLike } from "./assist";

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
