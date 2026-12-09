import { describe, expect, it } from "vitest";
import { DEFAULT_SORT, isTypeAheadKey, nextSort, parseSort, sortEntries, typeAheadIndex } from "./file-list";
import type { SftpEntry } from "./sftp";

const f = (name: string, size = 0, modified: number | null = null, mode: number | null = null, kind: SftpEntry["kind"] = "file"): SftpEntry =>
  ({ name, path: `/x/${name}`, kind, symlink: false, size, modified, mode });
const names = (l: SftpEntry[]) => l.map((e) => e.name);

describe("ordenar a lista de arquivos", () => {
  const list = [f("b.txt", 30, 200, 0o644), f("Zeta", 0, 50, 0o755, "dir"), f("a.txt", 10, 300, 0o600), f("arq10", 5, null, null), f("arq2", 7, 100, 0o644), f("alfa", 0, 10, 0o700, "dir")];

  it("por nome: pastas primeiro, sem diferenciar maiúsculas e entendendo números", () => {
    expect(names(sortEntries(list, DEFAULT_SORT))).toEqual(["alfa", "Zeta", "a.txt", "arq2", "arq10", "b.txt"]);
    expect(names(sortEntries(list, { key: "name", dir: "desc" }))).toEqual(["Zeta", "alfa", "b.txt", "arq10", "arq2", "a.txt"]);
  });
  it("por tamanho: pastas continuam primeiro e a direção vale dentro dos grupos", () => {
    expect(names(sortEntries(list, { key: "size", dir: "asc" }))).toEqual(["alfa", "Zeta", "arq10", "arq2", "a.txt", "b.txt"]);
    expect(names(sortEntries(list, { key: "size", dir: "desc" }))).toEqual(["alfa", "Zeta", "b.txt", "a.txt", "arq2", "arq10"]);
  });
  it("por data: o que não tem data fica sempre no fim", () => {
    expect(names(sortEntries(list, { key: "modified", dir: "asc" }))).toEqual(["alfa", "Zeta", "arq2", "b.txt", "a.txt", "arq10"]);
    expect(names(sortEntries(list, { key: "modified", dir: "desc" }))).toEqual(["Zeta", "alfa", "a.txt", "b.txt", "arq2", "arq10"]);
  });
  it("por permissões", () => {
    expect(names(sortEntries(list, { key: "mode", dir: "asc" })).slice(2)).toEqual(["a.txt", "arq2", "b.txt", "arq10"]);
  });
  it("não altera a lista original", () => {
    const copy = names(list);
    sortEntries(list, { key: "size", dir: "desc" });
    expect(names(list)).toEqual(copy);
  });
  it("clicar na mesma coluna inverte; coluna nova começa crescente", () => {
    expect(nextSort(DEFAULT_SORT, "name")).toEqual({ key: "name", dir: "desc" });
    expect(nextSort({ key: "name", dir: "desc" }, "size")).toEqual({ key: "size", dir: "asc" });
  });
  it("lê a ordenação guardada e ignora o que for inválido", () => {
    expect(parseSort('{"key":"size","dir":"desc"}')).toEqual({ key: "size", dir: "desc" });
    for (const bad of [null, "", "lixo", '{"key":"x","dir":"asc"}', '{"key":"name"}']) expect(parseSort(bad)).toEqual(DEFAULT_SORT);
  });
});

describe("busca por digitação", () => {
  const n = ["Documentos", "downloads", "docker.sh", "música", "Musicas.txt", "zeta"];
  it("vai ao primeiro que começa com o texto (sem diferenciar maiúsculas nem acentos)", () => {
    expect(typeAheadIndex(n, "m", -1)).toBe(3);
    expect(typeAheadIndex(n, "mus", -1)).toBe(3);
    expect(typeAheadIndex(n, "musi", 3)).toBe(3);
    expect(typeAheadIndex(n, "doc", -1)).toBe(0);
    expect(typeAheadIndex(n, "docs", 0)).toBe(-1);
  });
  it("refinar não pula para frente: «do» e depois «doc» ficam no mesmo item se ele ainda combina", () => {
    expect(typeAheadIndex(n, "do", 0)).toBe(0);
    expect(typeAheadIndex(n, "doc", 0)).toBe(0);
    expect(typeAheadIndex(n, "dow", 0)).toBe(1);
  });
  it("a mesma letra de novo passa ao próximo que começa com ela, dando a volta", () => {
    expect(typeAheadIndex(n, "d", -1)).toBe(0);
    expect(typeAheadIndex(n, "d", 0)).toBe(1);
    expect(typeAheadIndex(n, "dd", 1)).toBe(2);
    expect(typeAheadIndex(n, "d", 2)).toBe(0);
  });
  it("nada digitado ou lista vazia não acha nada", () => {
    expect(typeAheadIndex(n, "", 0)).toBe(-1);
    expect(typeAheadIndex([], "a", 0)).toBe(-1);
  });
  it("só teclas de digitação contam (nada com Ctrl/Alt; espaço só no meio)", () => {
    const k = (key: string, o = {}) => ({ key, ctrlKey: false, altKey: false, metaKey: false, ...o });
    expect(isTypeAheadKey(k("a"), "")).toBe(true);
    expect(isTypeAheadKey(k(" "), "")).toBe(false);
    expect(isTypeAheadKey(k(" "), "meu")).toBe(true);
    expect(isTypeAheadKey(k("a", { ctrlKey: true }), "")).toBe(false);
    expect(isTypeAheadKey(k("Enter"), "")).toBe(false);
    expect(isTypeAheadKey(k("F2"), "")).toBe(false);
  });
});
