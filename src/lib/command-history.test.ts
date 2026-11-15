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

describe("fixar comandos", () => {
  it("fixados aparecem primeiro nas sugestões, mesmo sendo mais antigos", () => {
    const h = new CommandHistory();
    h.add("a", "git status", 1000);
    h.add("a", "git stash", 2000);
    h.add("a", "git show", 3000);
    expect(h.matches("a", "git s")).toEqual(["git show", "git stash", "git status"]);
    expect(h.setPinned("a", "git status", true)).toBe(true);
    expect(h.matches("a", "git s")[0]).toBe("git status");
    expect(h.matchesAll("git s")[0]).toBe("git status");
    expect(h.setPinned("a", "git status", true)).toBe(false); // já estava
    h.setPinned("a", "git status", false);
    expect(h.matches("a", "git s")[0]).toBe("git show");
  });

  it("o limite tira o mais antigo que NÃO está fixado", () => {
    const h = new CommandHistory(3);
    h.add("a", "um", 1);
    h.add("a", "dois", 2);
    h.add("a", "tres", 3);
    h.setPinned("a", "um", true); // o mais antigo, mas fixado
    h.add("a", "quatro", 4);
    expect(h.rows("a").map((r) => r.c).sort()).toEqual(["quatro", "tres", "um"]); // saiu o "dois", não o "um" fixado
  });

  it("a fixação sobrevive a salvar e carregar, e a somar com o que já existe", () => {
    const h = new CommandHistory();
    h.add("a", "ls", 5);
    h.setPinned("a", "ls", true);
    h.add("a", "pwd", 6);
    const data = h.toData();
    expect(data.a.find((e) => e.c === "ls")?.p).toBe(true);
    expect(data.a.find((e) => e.c === "pwd")).not.toHaveProperty("p");
    const g = new CommandHistory();
    g.load(JSON.parse(JSON.stringify(data)));
    expect(g.rows("a").find((r) => r.c === "ls")?.p).toBe(true);
    const m = new CommandHistory();
    m.add("a", "ls", 9);
    m.merge(data);
    expect(m.rows("a").find((r) => r.c === "ls")).toMatchObject({ p: true, t: 9 });
  });
});

describe("gestão dos comandos lembrados", () => {
  const make = () => {
    const h = new CommandHistory();
    h.add("web", "ls -la", 1000);
    h.add("web", "ls -la", 2000); // 2 usos
    h.add("web", "df -h", 3000);
    h.add("db", "psql -l", 4000);
    return h;
  };

  it("lista de uma conexão ou de todas, com busca por trecho sem diferenciar maiúsculas", () => {
    const h = make();
    expect(h.rows("web").map((r) => r.c)).toEqual(["df -h", "ls -la"]);
    expect(h.rows(null).map((r) => [r.scope, r.c])).toEqual([["db", "psql -l"], ["web", "df -h"], ["web", "ls -la"]]);
    expect(h.rows(null, "  LS ").map((r) => r.c)).toEqual(["ls -la"]);
    expect(h.rows("web").find((r) => r.c === "ls -la")?.n).toBe(2);
    expect(h.scopes().sort()).toEqual(["db", "web"]);
  });

  it("remove um, vários e esvazia o escopo sem deixar o vazio para trás; avisa a mudança uma vez", () => {
    const h = make();
    let changes = 0;
    h.onChange(() => changes++);
    expect(h.remove("web", "df -h")).toBe(true);
    expect(h.remove("web", "df -h")).toBe(false);
    expect(h.removeMany([{ scope: "web", c: "ls -la" }, { scope: "db", c: "psql -l" }, { scope: "db", c: "nao-existe" }])).toBe(2);
    expect(changes).toBe(2);
    expect(h.scopes()).toEqual([]);
    expect(h.size()).toBe(0);
  });

  it("adiciona um comando manual (fixado) mas recusa o que o assistente nunca guardaria", () => {
    const h = make();
    expect(h.addManual("web", "systemctl status nginx", true, 5000)).toBeNull();
    expect(h.rows("web")[0]).toMatchObject({ c: "systemctl status nginx", p: true });
    expect(h.addManual("web", "   ")).toMatch(/Digite um comando/);
    expect(h.addManual("web", " ls")).toMatch(/começam com espaço/);
    expect(h.addManual("web", "a\nb")).toMatch(/uma linha/);
    expect(h.addManual("web", "mysql -u root -pSuperSecreta123")).toMatch(/senha ou chave/);
    expect(h.addManual("web", "x".repeat(2001))).toMatch(/longo demais/);
    expect(h.size("web")).toBe(3);
  });

  it("edita o texto (soma o uso se o novo já existir) e recusa texto inválido", () => {
    const h = make();
    expect(h.edit("web", "df -h", "df -hT")).toBeNull();
    expect(h.rows("web").map((r) => r.c).sort()).toEqual(["df -hT", "ls -la"]);
    expect(h.edit("web", "df -hT", "ls -la")).toBeNull(); // junta com o existente
    expect(h.rows("web")).toHaveLength(1);
    expect(h.rows("web")[0]).toMatchObject({ c: "ls -la", n: 3 });
    expect(h.edit("web", "ls -la", "")).toMatch(/Digite um comando/);
    expect(h.edit("web", "nao-existe", "x")).toMatch(/não existe mais/);
    expect(h.edit("web", "ls -la", "ls -la  ")).toBeNull(); // só espaços no fim: nada muda
  });

  it("copia para outra conexão mantendo uso e fixação, sem mexer na origem", () => {
    const h = make();
    h.setPinned("web", "ls -la", true);
    expect(h.copyTo("web", "ls -la", "db")).toBe(true);
    expect(h.rows("db").find((r) => r.c === "ls -la")).toMatchObject({ n: 2, p: true });
    expect(h.rows("web").some((r) => r.c === "ls -la")).toBe(true);
    expect(h.copyTo("web", "ls -la", "web")).toBe(false);
    expect(h.copyTo("web", "nao-existe", "db")).toBe(false);
    expect(h.copyTo("web", "df -h", "nova-conexao")).toBe(true);
    expect(h.scopes()).toContain("nova-conexao");
  });
});

describe("agrupar por comando e ordenar (mais recentes / mais usados)", () => {
  const make = () => {
    const h = new CommandHistory();
    h.add("web-01", "git status", 1000); h.add("web-01", "git status", 1100); h.add("web-01", "git status", 1200); // 3 usos, antigo
    h.add("web-02", "git status", 1300); // soma: 4 usos, último uso 1300
    h.add("web-01", "git show", 5000); // 1 uso, recente
    h.add("db", "git stash", 3000); h.add("db", "git stash", 3100); // 2 usos
    return h;
  };

  it("junta o mesmo comando de conexões diferentes, somando usos e guardando de onde veio", () => {
    const g = make().grouped("git s", 30, false, "recent");
    const status = g.find((x) => x.c === "git status")!;
    expect(status).toMatchObject({ n: 4, t: 1300 });
    expect(status.scopes.sort()).toEqual(["web-01", "web-02"]);
    expect(g.filter((x) => x.c === "git status")).toHaveLength(1);
  });

  it("modo «mais recentes»: pelo último uso", () => {
    expect(make().grouped("git s", 30, false, "recent").map((x) => x.c)).toEqual(["git show", "git stash", "git status"]);
  });

  it("modo «mais usados»: pelo total de usos (desempate pelo mais recente)", () => {
    expect(make().grouped("git s", 30, false, "frequent").map((x) => x.c)).toEqual(["git status", "git stash", "git show"]);
  });

  it("fixados vêm primeiro nos dois modos", () => {
    const h = make();
    h.setPinned("web-01", "git show", true);
    expect(h.grouped("git s", 30, false, "frequent")[0].c).toBe("git show");
    expect(h.grouped("git s", 30, false, "recent")[0]).toMatchObject({ c: "git show", p: true });
  });

  it("linha vazia só lista quando pedido; respeita o limite; matches/matchesAll aceitam o modo", () => {
    const h = make();
    expect(h.grouped("", 30)).toEqual([]);
    expect(h.grouped("", 2, true)).toHaveLength(2);
    expect(h.matches("web-01", "git s", 20, false, "frequent")[0]).toBe("git status");
    expect(h.matchesAll("git s", 20, false, "frequent")[0]).toBe("git status");
    expect(h.matchesAll("git s", 20, false, "recent")[0]).toBe("git show");
  });
});
