import { describe, expect, it, vi, afterEach } from "vitest";
import { expandHome, joinLocal, matchesFilter, readLastDir, rememberDir, saveNameProblem, selectionSummary, withDefaultExtension } from "./file-picker";

const f = (name: string, kind: "file" | "dir" = "file") => ({ name, kind });
const json = { name: "JSON", extensions: ["json"] };

describe("filtros do seletor", () => {
  it("pastas sempre passam; arquivos só com a extensão (sem diferenciar maiúsculas)", () => {
    expect(matchesFilter(f("a.json"), json)).toBe(true);
    expect(matchesFilter(f("A.JSON"), json)).toBe(true);
    expect(matchesFilter(f("a.txt"), json)).toBe(false);
    expect(matchesFilter(f("pasta.json", "dir"), json)).toBe(true);
    expect(matchesFilter(f("pasta", "dir"), json)).toBe(true);
  });
  it("sem filtro ou com lista vazia, tudo passa; sem extensão ou «.oculto» não casa com extensões", () => {
    expect(matchesFilter(f("x.qualquer"), null)).toBe(true);
    expect(matchesFilter(f("x"), { name: "Todos", extensions: [] })).toBe(true);
    expect(matchesFilter(f("Makefile"), json)).toBe(false);
    expect(matchesFilter(f(".json"), json)).toBe(false);
    expect(matchesFilter(f("a.tar.json"), json)).toBe(true);
  });
  it("vários tipos no mesmo filtro", () => {
    const xml = { name: "mRemoteNG", extensions: ["xml", "json"] };
    expect(matchesFilter(f("c.xml"), xml) && matchesFilter(f("c.json"), xml)).toBe(true);
    expect(matchesFilter(f("c.yaml"), xml)).toBe(false);
  });
});

describe("gravar", () => {
  it("acrescenta a extensão do filtro só quando o usuário não digitou nenhuma", () => {
    expect(withDefaultExtension("conexoes", json)).toBe("conexoes.json");
    expect(withDefaultExtension("conexoes.txt", json)).toBe("conexoes.txt");
    expect(withDefaultExtension("  nome  ", json)).toBe("nome.json");
    expect(withDefaultExtension("nome", null)).toBe("nome");
    expect(withDefaultExtension("nome", { name: "t", extensions: [] })).toBe("nome");
  });
  it("recusa nomes que não servem", () => {
    for (const bad of ["", "  ", ".", "..", "a/b", "a\\b", "a:b", "a*b", "a?b", 'a"b', "a<b", "a|b"]) expect(saveNameProblem(bad), bad).not.toBeNull();
    for (const ok of ["conexoes.json", "meu arquivo (1).txt", "ação.json"]) expect(saveNameProblem(ok), ok).toBeNull();
  });
});

describe("caminhos", () => {
  it("junta com as barras do próprio sistema", () => {
    expect(joinLocal("/home/ana", "a.txt")).toBe("/home/ana/a.txt");
    expect(joinLocal("C:\\Users\\ana", "a.txt")).toBe("C:\\Users\\ana\\a.txt");
    expect(joinLocal("C:\\", "a.txt")).toBe("C:\\a.txt");
  });
  it("«~» vira a pasta pessoal", () => {
    expect(expandHome("~", "/home/ana")).toBe("/home/ana");
    expect(expandHome("~/.ssh", "/home/ana")).toBe("/home/ana/.ssh");
    expect(expandHome("~/a/b", "/home/ana")).toBe("/home/ana/a/b");
    expect(expandHome("~\\.ssh", "C:\\Users\\ana")).toBe("C:\\Users\\ana\\.ssh");
    expect(expandHome("/etc", "/home/ana")).toBe("/etc");
    expect(expandHome("~ana/x", "/home/ana")).toBe("~ana/x");
  });
});

describe("rodapé e última pasta", () => {
  it("resume o que será escolhido", () => {
    expect(selectionSummary("file", [], "/x")).toBe("Nenhum arquivo selecionado");
    expect(selectionSummary("file", ["a.txt"], "/x")).toBe("a.txt");
    expect(selectionSummary("files", ["a", "b", "c"], "/x")).toBe("3 arquivos selecionados");
    expect(selectionSummary("dir", [], "/home/ana")).toBe("/home/ana");
    expect(selectionSummary("dir", ["sub"], "/home/ana")).toBe("sub");
    expect(selectionSummary("dir", [], "")).toBe("Unidades");
  });
  describe("lembrar a pasta", () => {
    const store = new Map<string, string>();
    afterEach(() => { vi.unstubAllGlobals(); store.clear(); });
    it("guarda por propósito e ignora sem propósito ou sem armazenamento", () => {
      vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) });
      rememberDir("chave", "/home/ana/.ssh");
      rememberDir(undefined, "/x");
      rememberDir("logs", "");
      expect(readLastDir("chave")).toBe("/home/ana/.ssh");
      expect(readLastDir("logs")).toBeNull();
      expect(readLastDir(undefined)).toBeNull();
      vi.stubGlobal("localStorage", { getItem: () => { throw new Error("x"); }, setItem: () => { throw new Error("x"); } });
      expect(readLastDir("chave")).toBeNull();
      expect(() => rememberDir("chave", "/y")).not.toThrow();
    });
  });
});
