import { describe, expect, it, vi } from "vitest";
import { CommandHistory, MAX_COMMAND_LENGTH, MAX_SCOPES, rejectReason } from "./command-history";

const T = 1_700_000_000_000;

describe("add / matches", () => {
  it("lembra comandos e os devolve do mais recente ao mais antigo, só os que começam com o prefixo", () => {
    const h = new CommandHistory();
    h.add("c1", "echo um", T);
    h.add("c1", "ls -la", T + 1);
    h.add("c1", "echo dois", T + 2);
    h.add("c1", "echo tres", T + 3);
    expect(h.matches("c1", "echo")).toEqual(["echo tres", "echo dois", "echo um"]);
    expect(h.matches("c1", "echo d")).toEqual(["echo dois"]);
    expect(h.matches("c1", "l")).toEqual(["ls -la"]);
    expect(h.matches("c1", "zzz")).toEqual([]);
  });

  it("a busca é por prefixo e diferencia maiúsculas (como o shell)", () => {
    const h = new CommandHistory();
    h.add("c", "Echo A", T);
    h.add("c", "echo a", T + 1);
    expect(h.matches("c", "echo")).toEqual(["echo a"]);
    expect(h.matches("c", "cho")).toEqual([]); // não é busca por trecho
  });

  it("não devolve o próprio texto digitado nem prefixo vazio (não há o que completar)", () => {
    const h = new CommandHistory();
    h.add("c", "uptime", T);
    expect(h.matches("c", "uptime")).toEqual([]);
    expect(h.matches("c", "")).toEqual([]);
  });

  it("repetir um comando não duplica: sobe para o topo e conta o uso", () => {
    const h = new CommandHistory();
    h.add("c", "git status", T);
    h.add("c", "git pull", T + 1);
    h.add("c", "git status", T + 2);
    expect(h.matches("c", "git")).toEqual(["git status", "git pull"]);
    expect(h.size("c")).toBe(2);
    expect(h.toData().c.find((e) => e.c === "git status")?.n).toBe(2);
  });

  it("espaços no fim são ignorados ao gravar", () => {
    const h = new CommandHistory();
    h.add("c", "ls   ", T);
    h.add("c", "ls", T + 1);
    expect(h.size("c")).toBe(1);
  });

  it("escopos são independentes (produção não vaza para homologação)", () => {
    const h = new CommandHistory();
    h.add("prod", "systemctl restart app", T);
    h.add("hml", "systemctl status app", T);
    expect(h.matches("prod", "systemctl")).toEqual(["systemctl restart app"]);
    expect(h.matches("hml", "systemctl")).toEqual(["systemctl status app"]);
    expect(h.matches("outra", "systemctl")).toEqual([]);
  });

  it("empate de horário desempata por uso e depois pelo texto, de forma estável", () => {
    const h = new CommandHistory();
    h.add("c", "ls b", T);
    h.add("c", "ls a", T);
    h.add("c", "ls b", T); // b usado 2x
    expect(h.matches("c", "ls")).toEqual(["ls b", "ls a"]);
  });

  it("o limite por escopo descarta os menos recentes", () => {
    const h = new CommandHistory(3);
    for (let i = 0; i < 5; i++) h.add("c", `cmd ${i}`, T + i);
    expect(h.size("c")).toBe(3);
    expect(h.matches("c", "cmd")).toEqual(["cmd 4", "cmd 3", "cmd 2"]);
  });

  it("limita a quantidade de escopos", () => {
    const h = new CommandHistory();
    for (let i = 0; i < MAX_SCOPES; i++) expect(h.add(`s${i}`, "ls", T)).toBe(true);
    expect(h.add("um-a-mais", "ls", T)).toBe(false);
    expect(h.add("s0", "pwd", T)).toBe(true); // escopo existente continua aceitando
  });

  it("respeita o limite de resultados", () => {
    const h = new CommandHistory();
    for (let i = 0; i < 30; i++) h.add("c", `echo ${i}`, T + i);
    expect(h.matches("c", "echo", 5)).toHaveLength(5);
  });
});

describe("o que NÃO entra", () => {
  it.each([
    ["vazio", ""],
    ["só espaços", "   "],
    ["começa com espaço", " ls"],
    ["várias linhas", "echo a\necho b"],
    ["longo demais", "x".repeat(MAX_COMMAND_LENGTH + 1)],
    ["segredo (token)", "export API_TOKEN=abc"],
    ["segredo (senha na URL)", "curl https://u:p@host.example.com"],
    ["segredo (-p)", "mysql -u root -pSegredo"],
  ])("%s", (_n, cmd) => {
    const h = new CommandHistory();
    expect(h.add("c", cmd, T)).toBe(false);
    expect(h.size()).toBe(0);
    expect(rejectReason(cmd)).not.toBeNull();
  });

  it("o limite de tamanho conta caracteres, não bytes", () => {
    expect(rejectReason("ç".repeat(MAX_COMMAND_LENGTH))).toBeNull();
  });
});

describe("clear / eventos", () => {
  it("apaga um escopo ou tudo e avisa só quando algo mudou", () => {
    const h = new CommandHistory();
    const fn = vi.fn();
    h.onChange(fn);
    h.add("a", "ls", T);
    h.add("b", "pwd", T);
    fn.mockClear();
    h.clear("a");
    expect(h.size("a")).toBe(0);
    expect(h.size("b")).toBe(1);
    expect(fn).toHaveBeenCalledTimes(1);
    h.clear("a"); // já vazio: nada muda
    expect(fn).toHaveBeenCalledTimes(1);
    h.clear();
    expect(h.size()).toBe(0);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("onChange pode ser cancelado", () => {
    const h = new CommandHistory();
    const fn = vi.fn();
    const off = h.onChange(fn);
    h.add("a", "ls", T);
    off();
    h.add("a", "pwd", T);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe("load / toData (o que veio do disco não é confiável)", () => {
  it("ida e volta", () => {
    const h = new CommandHistory();
    h.add("a", "ls", T);
    h.add("a", "ls", T + 5);
    h.add("b", "pwd", T);
    const copy = new CommandHistory();
    copy.load(JSON.parse(JSON.stringify(h.toData())));
    expect(copy.toData()).toEqual(h.toData());
  });

  it("lixo vira histórico vazio, sem estourar", () => {
    const h = new CommandHistory();
    for (const raw of [null, undefined, 3, "x", [], { a: "não é lista" }, { a: [null, 3, "x", {}] }]) {
      expect(() => h.load(raw)).not.toThrow();
      expect(h.size()).toBe(0);
    }
  });

  it("descarta entradas inválidas e segredos que escaparam de uma versão antiga", () => {
    const h = new CommandHistory();
    h.load({
      c: [
        { c: "ls", n: 2, t: T },
        { c: "export TOKEN=abc", n: 1, t: T },
        { c: "", n: 1, t: T },
        { c: " com espaço", n: 1, t: T },
        { c: 5, n: 1, t: T },
        { c: "pwd" }, // sem n e t: vira n=1, t=0
      ],
    });
    // Sobram só as entradas boas; a sem `n` e `t` entra normalizada.
    expect(h.toData().c.map((e) => e.c).sort()).toEqual(["ls", "pwd"]);
    expect(h.toData().c.find((e) => e.c === "pwd")).toEqual({ c: "pwd", n: 1, t: 0 });
    expect(h.toData().c.find((e) => e.c === "ls")?.n).toBe(2);
  });

  it("contagem e horário inválidos são normalizados", () => {
    const h = new CommandHistory();
    h.load({ c: [{ c: "ls -la", n: -4, t: "ontem" }, { c: "pwd", n: 2.7, t: T }] });
    const data = h.toData().c;
    expect(data.find((e) => e.c === "ls -la")).toEqual({ c: "ls -la", n: 1, t: 0 });
    expect(data.find((e) => e.c === "pwd")?.n).toBe(2);
  });

  it("entradas repetidas no arquivo ficam com a mais recente; o limite por escopo vale", () => {
    const h = new CommandHistory(2);
    h.load({ c: [{ c: "a", n: 1, t: 1 }, { c: "a", n: 1, t: 9 }, { c: "b", n: 1, t: 5 }, { c: "d", n: 1, t: 7 }] });
    expect(h.toData().c.map((e) => e.c)).toEqual(["a", "d"]);
    expect(h.toData().c[0].t).toBe(9);
  });

  it("carregar substitui o que havia", () => {
    const h = new CommandHistory();
    h.add("velho", "ls", T);
    h.load({ novo: [{ c: "pwd", n: 1, t: T }] });
    expect(h.size("velho")).toBe(0);
    expect(h.size("novo")).toBe(1);
  });
});

describe("merge", () => {
  it("soma ao que já existe, ficando com o uso mais recente e a maior contagem", () => {
    const h = new CommandHistory();
    h.add("c", "ls", T + 10);
    h.add("c", "só na memória", T + 5);
    h.merge({ c: [{ c: "ls", n: 5, t: T }, { c: "só no disco", n: 1, t: T + 1 }], outro: [{ c: "pwd", n: 1, t: T }] });
    const c = h.toData().c;
    expect(c.find((e) => e.c === "ls")).toEqual({ c: "ls", n: 5, t: T + 10 });
    expect(c.map((e) => e.c).sort()).toEqual(["ls", "só na memória", "só no disco"]);
    expect(h.size("outro")).toBe(1);
  });

  it("merge de lixo não apaga nada", () => {
    const h = new CommandHistory();
    h.add("c", "ls", T);
    h.merge(null);
    h.merge("x");
    h.merge([]);
    expect(h.size("c")).toBe(1);
  });
});

describe("matchesAll (escopo global)", () => {
  it("soma todas as conexões, sem repetir, do mais recente ao mais antigo", () => {
    const h = new CommandHistory();
    h.add("a", "echo um", T);
    h.add("b", "echo dois", T + 5);
    h.add("b", "echo um", T + 9); // o mesmo comando em outra conexão: conta uma vez, com o uso mais recente
    h.add("c", "ls", T + 20);
    expect(h.matchesAll("echo")).toEqual(["echo um", "echo dois"]);
    expect(h.matchesAll("l")).toEqual(["ls"]);
  });

  it("segue as mesmas regras do escopo único (prefixo, sem igual, sem vazio, com limite)", () => {
    const h = new CommandHistory();
    h.add("a", "uptime", T);
    expect(h.matchesAll("uptime")).toEqual([]);
    expect(h.matchesAll("")).toEqual([]);
    expect(h.matchesAll("x")).toEqual([]);
    for (let i = 0; i < 30; i++) h.add("a", `echo ${i}`, T + i);
    expect(h.matchesAll("echo", 5)).toHaveLength(5);
  });

  it("não mistura com o que ficaria só numa conexão quando se pede uma conexão", () => {
    const h = new CommandHistory();
    h.add("a", "echo a", T);
    h.add("b", "echo b", T);
    expect(h.matches("a", "echo")).toEqual(["echo a"]);
    expect(h.matchesAll("echo").sort()).toEqual(["echo a", "echo b"]);
  });
});

describe("histórico recente (prefixo vazio)", () => {
  it("só devolve algo quando pedido de propósito", () => {
    const h = new CommandHistory();
    h.add("a", "ls");
    h.add("a", "pwd");
    expect(h.matches("a", "")).toEqual([]);
    expect([...h.matches("a", "", 20, true)].sort()).toEqual(["ls", "pwd"]);
    expect(h.matchesAll("")).toEqual([]);
    expect(h.matchesAll("", 20, true)).toEqual(expect.arrayContaining(["pwd", "ls"]));
  });
});
