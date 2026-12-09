import { describe, expect, it } from "vitest";
import { baseName, crumbs, formatMode, formatSize, formatTime, isExistsError, joinPath, nameProblem, parentPath, formatOctal, parseOctal, toggleBit } from "./sftp";

describe("caminhos remotos", () => {
  it("pasta pai", () => {
    expect(parentPath("/home/deploy/logs")).toBe("/home/deploy");
    expect(parentPath("/home")).toBe("/");
    expect(parentPath("/")).toBe("/");
    expect(parentPath("/home/deploy/")).toBe("/home");
  });
  it("juntar com uma barra só", () => {
    expect(joinPath("/a", "b")).toBe("/a/b");
    expect(joinPath("/", "b")).toBe("/b");
    expect(joinPath("/a/", "b")).toBe("/a/b");
  });
  it("trilha de navegação", () => {
    expect(crumbs("/")).toEqual([{ name: "/", path: "/" }]);
    expect(crumbs("/home/deploy")).toEqual([
      { name: "/", path: "/" }, { name: "home", path: "/home" }, { name: "deploy", path: "/home/deploy" },
    ]);
  });
  it("nome do arquivo local em Windows e Linux", () => {
    expect(baseName("C:\\Users\\ana\\relatório.pdf")).toBe("relatório.pdf");
    expect(baseName("/home/ana/a.txt")).toBe("a.txt");
  });
});

describe("formatação", () => {
  it("tamanhos", () => {
    expect(formatSize(0)).toBe("0 B");
    expect(formatSize(1023)).toBe("1023 B");
    expect(formatSize(1536)).toBe("1,5 KB");
    expect(formatSize(1024)).toBe("1 KB");
    expect(formatSize(48 * 1024 * 1024)).toBe("48 MB");
    expect(formatSize(-1)).toBe("");
  });
  it("permissões", () => {
    expect(formatMode(0o755)).toBe("rwxr-xr-x");
    expect(formatMode(0o644)).toBe("rw-r--r--");
    expect(formatMode(0o100600)).toBe("rw-------"); // ignora o tipo de arquivo
    expect(formatMode(null)).toBe("");
  });
  it("data", () => {
    expect(formatTime(null)).toBe("");
    expect(formatTime(0)).toMatch(/^\d{2}\/\d{2}\/19(69|70) \d{2}:\d{2}$/);
  });
});

describe("nomes", () => {
  it("rejeita vazio, . e .. e barras", () => {
    for (const bad of ["", "  ", ".", "..", "a/b", "/x"]) expect(nameProblem(bad), bad).not.toBeNull();
    for (const ok of ["a", "a b", ".bashrc", "relatório 2026.pdf"]) expect(nameProblem(ok), ok).toBeNull();
  });
  it("só 'já existe' oferece substituir", () => {
    expect(isExistsError("já existe: /a")).toBe(true);
    expect(isExistsError("permissão negada")).toBe(false);
  });
});

describe("permissões em octal", () => {
  it("lê 3 ou 4 dígitos octais e recusa o resto", () => {
    expect(parseOctal("644")).toBe(0o644);
    expect(parseOctal(" 0755 ")).toBe(0o755);
    expect(parseOctal("2755")).toBe(0o2755);
    for (const bad of ["", "64", "888", "12345", "rwx", "6 44", "-644"]) expect(parseOctal(bad), bad).toBeNull();
  });
  it("escreve com 3 casas (4 só com bits especiais)", () => {
    expect(formatOctal(0o644)).toBe("644");
    expect(formatOctal(0o7)).toBe("007");
    expect(formatOctal(0o4755)).toBe("4755");
    expect(formatOctal(0o100644)).toBe("644"); // tipo de arquivo não entra
  });
  it("liga e desliga um bit sem mexer nos outros", () => {
    expect(toggleBit(0o644, 0o100)).toBe(0o744);
    expect(toggleBit(0o744, 0o100)).toBe(0o644);
  });
});
