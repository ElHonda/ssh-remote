import { describe, expect, it } from "vitest";
import { LineTracker } from "./line-tracker";

const ESC = "\x1b";
const UP = `${ESC}[A`, DOWN = `${ESC}[B`, RIGHT = `${ESC}[C`, LEFT = `${ESC}[D`, HOME = `${ESC}[H`, DEL = `${ESC}[3~`;

/** Digita caractere a caractere, como o terminal envia. */
const typeChars = (t: LineTracker, s: string): string[] => [...s].flatMap((c) => t.feed(c));

describe("digitação linear", () => {
  it("acompanha o texto e grava a linha no Enter", () => {
    const t = new LineTracker();
    expect(typeChars(t, "ls -la")).toEqual([]);
    expect(t.text).toBe("ls -la");
    expect(t.active).toBe(true);
    expect(t.feed("\r")).toEqual(["ls -la"]);
    expect(t.text).toBe(""); // linha nova
    expect(t.active).toBe(true);
  });

  it("vários caracteres de uma vez (colagem sem colchetes) e Enter junto", () => {
    const t = new LineTracker();
    expect(t.feed("uptime\r")).toEqual(["uptime"]);
  });

  it("várias linhas no mesmo pedaço viram várias gravações, em ordem", () => {
    const t = new LineTracker();
    expect(t.feed("echo a\recho b\r")).toEqual(["echo a", "echo b"]);
  });

  it("Backspace apaga o último caractere (inclusive acentos e emojis)", () => {
    const t = new LineTracker();
    typeChars(t, "ecoo");
    t.feed("\x7f");
    expect(t.text).toBe("eco");
    typeChars(t, "ção😀");
    t.feed("\x7f");
    expect(t.text).toBe("ecoção");
    t.feed("\x7f".repeat(20)); // apagar demais não quebra
    expect(t.text).toBe("");
    expect(t.active).toBe(true);
  });

  it("Ctrl+C descarta a linha; Ctrl+U apaga a linha mas continua a mesma", () => {
    const t = new LineTracker();
    typeChars(t, "rm -rf /");
    t.feed("\x03");
    expect(t.text).toBe("");
    expect(t.feed("\r")).toEqual([]); // nada foi executado: nada é gravado
    typeChars(t, "errado");
    t.feed("\x15");
    typeChars(t, "certo");
    expect(t.feed("\r")).toEqual(["certo"]);
  });

  it("Enter numa linha vazia ou só de espaços não grava nada", () => {
    const t = new LineTracker();
    expect(t.feed("\r")).toEqual([]);
    expect(t.feed("   \r")).toEqual([]);
  });

  it("linha que começa com espaço não é gravada (como o HISTCONTROL=ignorespace)", () => {
    const t = new LineTracker();
    expect(t.feed(" comando secreto\r")).toEqual([]);
    expect(t.feed("normal\r")).toEqual(["normal"]);
  });

  it("Ctrl+K e Ctrl+L não mudam nada (o cursor está no fim e a linha continua)", () => {
    const t = new LineTracker();
    typeChars(t, "ls");
    t.feed("\x0b");
    t.feed("\x0c");
    expect(t.text).toBe("ls");
    expect(t.trusted).toBe(true);
  });
});

describe("teclas que o app não sabe acompanhar tornam a linha não confiável", () => {
  it.each([
    ["seta para a esquerda", LEFT],
    ["seta para cima (histórico do shell)", UP],
    ["seta para baixo", DOWN],
    ["seta para a direita", RIGHT],
    ["Home", HOME],
    ["Delete", DEL],
    ["Tab (completar do shell)", "\t"],
    ["Ctrl+A", "\x01"],
    ["Ctrl+E", "\x05"],
    ["Ctrl+R (busca reversa)", "\x12"],
    ["Ctrl+W", "\x17"],
    ["Alt+B", `${ESC}b`],
    ["SS3 (teclado de aplicação)", `${ESC}OA`],
  ])("%s", (_name, key) => {
    const t = new LineTracker();
    typeChars(t, "ech");
    t.feed(key);
    expect(t.trusted).toBe(false);
    expect(t.active).toBe(false);
    typeChars(t, "o oi");
    expect(t.feed("\r")).toEqual([]); // não grava o que pode estar errado
  });

  it("a confiança volta na linha seguinte", () => {
    const t = new LineTracker();
    typeChars(t, "cd /va");
    t.feed("\t");
    t.feed("\r");
    expect(t.trusted).toBe(true);
    expect(t.feed("ls\r")).toEqual(["ls"]);
  });

  it("Ctrl+C também recupera a confiança", () => {
    const t = new LineTracker();
    t.feed(LEFT);
    expect(t.trusted).toBe(false);
    t.feed("\x03");
    expect(t.trusted).toBe(true);
  });

  it("um escape no meio de um pedaço não 'engole' o texto seguinte", () => {
    const t = new LineTracker();
    t.feed(`ab${LEFT}cd`);
    expect(t.trusted).toBe(false);
    t.feed("\r");
    expect(t.feed(`x${UP}y\r`)).toEqual([]);
    expect(t.feed("ok\r")).toEqual(["ok"]);
  });

  it("foco da janela (ESC [ I / O) não é teclado e não atrapalha", () => {
    const t = new LineTracker();
    typeChars(t, "ls");
    t.feed(`${ESC}[I`);
    t.feed(`${ESC}[O`);
    expect(t.trusted).toBe(true);
    expect(t.text).toBe("ls");
  });
});

describe("colagem entre colchetes", () => {
  const paste = (s: string) => `${ESC}[200~${s}${ESC}[201~`;

  it("o texto colado entra na linha como se tivesse sido digitado", () => {
    const t = new LineTracker();
    typeChars(t, "echo ");
    t.feed(paste("colado"));
    expect(t.text).toBe("echo colado");
    expect(t.feed("\r")).toEqual(["echo colado"]);
  });

  it("colagem de várias linhas grava cada linha completa; a última fica aguardando o Enter", () => {
    const t = new LineTracker();
    expect(t.feed(paste("ls\npwd\nwhoami"))).toEqual(["ls", "pwd"]);
    expect(t.text).toBe("whoami");
    expect(t.feed("\r")).toEqual(["whoami"]);
  });

  it("CRLF dentro da colagem conta uma quebra só", () => {
    const t = new LineTracker();
    expect(t.feed(paste("a\r\nb\r\n"))).toEqual(["a", "b"]);
  });

  it("as marcas de colagem não deixam a linha não confiável", () => {
    const t = new LineTracker();
    t.feed(paste("abc"));
    expect(t.trusted).toBe(true);
  });

  it("caracteres de controle dentro da colagem são ignorados (não viram teclas)", () => {
    const t = new LineTracker();
    t.feed(paste("a\x01b\x1b[Dc"));
    // ESC dentro da colagem ainda é tratado como escape: a linha deixa de ser confiável por segurança.
    expect(t.trusted).toBe(false);
  });
});

describe("segredos e programas que não são shell", () => {
  it("depois de um pedido de senha, a linha é secreta: não grava e não sugere", () => {
    const t = new LineTracker();
    t.markSecretPrompt();
    expect(t.active).toBe(false);
    typeChars(t, "hunter2");
    expect(t.feed("\r")).toEqual([]);
    expect(t.active).toBe(true); // a linha seguinte volta ao normal
    expect(t.feed("ls\r")).toEqual(["ls"]);
  });

  it("o aviso de senha só vale se nada foi digitado ainda (não apaga uma linha em andamento)", () => {
    const t = new LineTracker();
    typeChars(t, "ls");
    t.markSecretPrompt();
    expect(t.secret).toBe(false);
    expect(t.feed("\r")).toEqual(["ls"]);
  });

  it("prompt que não é de shell (python, mysql…) não grava", () => {
    const t = new LineTracker();
    t.markForeign(true);
    expect(t.feed("import os\r")).toEqual([]);
    t.markForeign(false);
    expect(t.feed("ls\r")).toEqual(["ls"]);
  });

  it("Ctrl+C em um pedido de senha cancela o modo secreto", () => {
    const t = new LineTracker();
    t.markSecretPrompt();
    t.feed("\x03");
    expect(t.secret).toBe(false);
  });
});

describe("dirty (algo foi digitado, mesmo sem confiança)", () => {
  it("fica verdadeiro ao digitar e volta a falso na linha seguinte", () => {
    const t = new LineTracker();
    expect(t.dirty).toBe(false);
    typeChars(t, "ec");
    expect(t.dirty).toBe(true);
    t.feed("\r");
    expect(t.dirty).toBe(false);
  });

  it("continua verdadeiro mesmo quando a linha deixou de ser confiável (para explicar o motivo ao usuário)", () => {
    const t = new LineTracker();
    typeChars(t, "ech");
    t.feed("\x1b[D");
    typeChars(t, "x");
    expect(t.trusted).toBe(false);
    expect(t.dirty).toBe(true);
  });

  it("teclas de controle sozinhas não sujam a linha, e Ctrl+C limpa", () => {
    const t = new LineTracker();
    t.feed("\x1b[A");
    expect(t.dirty).toBe(false);
    typeChars(t, "a");
    t.feed("\x03");
    expect(t.dirty).toBe(false);
  });

  it("colar texto suja a linha", () => {
    const t = new LineTracker();
    t.feed("\x1b[200~colado\x1b[201~");
    expect(t.dirty).toBe(true);
  });
});

describe("respostas automáticas do terminal", () => {
  it("DA, DSR, posição do cursor e cores não tiram a linha do controle nem entram no texto", () => {
    const t = new LineTracker();
    t.feed("git ");
    t.feed("\x1b[?1;2c\x1b[0n\x1b[24;80R\x1b[?2004;2$y");
    t.feed("\x1b]11;rgb:1e1e/1e1e/1e1e\x07\x1b]10;rgb:ffff/ffff/ffff\x1b\\");
    t.feed("status");
    expect(t.trusted).toBe(true);
    expect(t.text).toBe("git status");
    expect(t.feed("\r")).toEqual(["git status"]);
  });

  it("uma seta de verdade ainda tira a linha do controle e diz qual tecla foi", () => {
    const t = new LineTracker();
    t.feed("ls");
    t.feed("\x1b[A");
    expect(t.trusted).toBe(false);
    expect(t.lostBy).toBe("↑");
    const u = new LineTracker();
    u.feed("ls\t");
    expect(u.lostBy).toBe("Tab");
  });
});

describe("Esc sozinho e releitura da linha pela tela", () => {
  it("um Esc sozinho não tira a linha do controle", () => {
    const t = new LineTracker();
    t.feed("git s", 1000);
    t.feed("\x1b", 1100);
    expect(t.trusted).toBe(true);
    expect(t.text).toBe("git s");
    expect(t.feed("\r", 5000)).toEqual(["git s"]);
  });

  it("uma tecla imprimível logo depois do Esc vira Alt+tecla e a linha se perde (como no readline)", () => {
    const t = new LineTracker();
    t.feed("ls", 1000);
    t.feed("\x1b", 2000);
    t.feed("b", 2100); // 100 ms depois: Esc, b = voltar uma palavra
    expect(t.trusted).toBe(false);
    expect(t.lostBy).toBe("Esc + b");
  });

  it("depois de meio segundo o Esc já era uma tecla à parte: a linha segue acompanhada", () => {
    const t = new LineTracker();
    t.feed("ls", 1000);
    t.feed("\x1b", 2000);
    t.feed("a", 2600);
    expect(t.trusted).toBe(true);
    expect(t.text).toBe("lsa");
  });

  it("Esc seguido de Enter ou Ctrl+C não perde a linha", () => {
    const t = new LineTracker();
    t.feed("ls", 1000);
    t.feed("\x1b", 2000);
    t.feed("\x03", 2050); // Ctrl+C
    expect(t.trusted).toBe(true);
    expect(t.text).toBe("");
  });

  it("Alt+tecla no mesmo pedaço (ESC b junto) continua perdendo a linha", () => {
    const t = new LineTracker();
    t.feed("ls");
    t.feed("\x1bb");
    expect(t.trusted).toBe(false);
  });

  it("«linha nova»: só até digitar algo, perder o controle ou reler pela tela", () => {
    const t = new LineTracker();
    expect(t.fresh).toBe(true);
    t.feed("a");
    expect(t.fresh).toBe(false);
    t.reset();
    expect(t.fresh).toBe(true);
    t.feed("\t");
    expect(t.fresh).toBe(false);
  });

  it("releitura: volta a acompanhar a linha, serve para sugerir, mas não é gravada no histórico", () => {
    const t = new LineTracker();
    t.feed("git sta");
    t.feed("\t"); // Tab: o shell mudou a linha sem o app ver
    expect(t.active).toBe(false);
    t.resync("git status");
    expect(t.active).toBe(true);
    expect(t.text).toBe("git status");
    expect(t.synced).toBe(true);
    t.feed(" -s"); // digitar depois continua acompanhado
    expect(t.text).toBe("git status -s");
    expect(t.feed("\r")).toEqual([]); // não grava: a linha veio da tela
    expect(t.synced).toBe(false); // e a próxima linha começa limpa
    expect(t.text).toBe("");
  });

  it("releitura com a linha vazia (apagou tudo) deixa o assistente ativo de novo", () => {
    const t = new LineTracker();
    t.feed("ls");
    t.feed("\x15"); // Ctrl+U apaga a linha: aqui o app acompanha...
    t.feed("\x01"); // ...mas Ctrl+A perde o controle
    expect(t.active).toBe(false);
    t.resync("");
    expect(t.active).toBe(true);
    expect(t.text).toBe("");
  });

  it("não relê durante pedido de senha nem em prompt que não é de shell", () => {
    const t = new LineTracker();
    t.markSecretPrompt();
    t.feed("x\t");
    t.resync("segredo");
    expect(t.secret).toBe(true);
    expect(t.text).not.toBe("segredo");
  });
});

describe("releitura contínua", () => {
  it("unsync devolve a linha ao estado «sem acompanhamento»", () => {
    const t = new LineTracker();
    t.feed("ls\t");
    t.resync("ls");
    expect(t.active).toBe(true);
    t.unsync("tela");
    expect(t.active).toBe(false);
    expect(t.synced).toBe(false);
    expect(t.lostBy).toBe("tela");
  });
});
