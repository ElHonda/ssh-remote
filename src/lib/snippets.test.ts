import { describe, expect, it } from "vitest";
import { filterSnippets, newSnippet, payload, previewLine, validateSnippet } from "./snippets";
import type { Snippet } from "../types";

const sn = (name: string, command: string, id = name): Snippet => ({ id, name, command, run: true });
const LIST = [sn("Reiniciar nginx", "sudo systemctl restart nginx"), sn("Uso de disco", "df -h"), sn("Logs do nginx", "tail -f /var/log/nginx/error.log"), sn("Atualizar", "sudo apt update && sudo apt upgrade -y")];

describe("validateSnippet", () => {
  it("exige nome e comando e respeita os limites", () => {
    expect(validateSnippet({ name: "", command: "ls" })).toMatch(/nome/);
    expect(validateSnippet({ name: "   ", command: "ls" })).toMatch(/nome/);
    expect(validateSnippet({ name: "a", command: "" })).toMatch(/comando/);
    expect(validateSnippet({ name: "a", command: " \n " })).toMatch(/comando/);
    expect(validateSnippet({ name: "x".repeat(81), command: "ls" })).toMatch(/nome passa/);
    expect(validateSnippet({ name: "x".repeat(80), command: "ls" })).toBeNull();
    expect(validateSnippet({ name: "a", command: "y".repeat(10_001) })).toMatch(/comando passa/);
    expect(validateSnippet({ name: "ç".repeat(80), command: "ls" })).toBeNull(); // caracteres, não bytes
  });

  it("um snippet novo nasce executando ao enviar, com id único", () => {
    const a = newSnippet(), b = newSnippet();
    expect(a.run).toBe(true);
    expect(a.id).not.toBe(b.id);
  });
});

describe("filterSnippets", () => {
  it("busca vazia devolve tudo na ordem original", () => {
    expect(filterSnippets(LIST, "").map((s) => s.name)).toEqual(LIST.map((s) => s.name));
    expect(filterSnippets(LIST, "   ")).toHaveLength(4);
  });

  it("ordena: nome que começa, nome que contém, comando que contém", () => {
    expect(filterSnippets(LIST, "nginx").map((s) => s.name)).toEqual(["Reiniciar nginx", "Logs do nginx"]); // nos dois o nome contém
    expect(filterSnippets(LIST, "re").map((s) => s.name)).toEqual(["Reiniciar nginx"]); // começa com "re"? sim; os demais não casam
    expect(filterSnippets(LIST, "log").map((s) => s.name)).toEqual(["Logs do nginx"]);
    expect(filterSnippets(LIST, "df").map((s) => s.name)).toEqual(["Uso de disco"]); // só pelo comando
    expect(filterSnippets(LIST, "apt").map((s) => s.name)).toEqual(["Atualizar"]);
  });

  it("nome que começa com o termo vem antes de nome que só contém", () => {
    const l = [sn("Ver logs", "journalctl"), sn("Logs do nginx", "tail"), sn("Outro", "cat /var/log/x")];
    expect(filterSnippets(l, "log").map((s) => s.name)).toEqual(["Logs do nginx", "Ver logs", "Outro"]);
  });

  it("ignora maiúsculas e acentos", () => {
    const l = [sn("Reinício do serviço", "systemctl restart x")];
    expect(filterSnippets(l, "REINICIO")).toHaveLength(1);
    expect(filterSnippets(l, "início")).toHaveLength(1);
  });

  it("sem resultado devolve vazio, e não altera a lista original", () => {
    const copy = [...LIST];
    expect(filterSnippets(LIST, "zzz")).toEqual([]);
    expect(LIST).toEqual(copy);
  });
});

describe("previewLine / payload", () => {
  it("mostra a primeira linha útil e quantas faltam", () => {
    expect(previewLine("uptime")).toBe("uptime");
    expect(previewLine("\n  echo a\necho b\n\necho c")).toBe("echo a … (+2)");
    expect(previewLine("a\r\nb")).toBe("a … (+1)");
    expect(previewLine("")).toBe("");
  });
  it("normaliza as quebras de linha do Windows ao enviar", () => {
    expect(payload({ command: "a\r\nb\rc\nd" })).toBe("a\nb\nc\nd");
  });
});
