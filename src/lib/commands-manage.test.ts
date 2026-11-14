import { describe, expect, it } from "vitest";
import { relativeTime, rowKey, scopeName, snippetNameFor } from "./commands-manage";

const NOW = new Date(2026, 10, 13, 12, 0, 0).getTime();

describe("relativeTime", () => {
  it("fala em minutos, horas, ontem, dias e depois a data", () => {
    expect(relativeTime(NOW - 10_000, NOW)).toBe("agora");
    expect(relativeTime(NOW - 5 * 60_000, NOW)).toBe("há 5 min");
    expect(relativeTime(NOW - 3 * 3600_000, NOW)).toBe("há 3 h");
    expect(relativeTime(NOW - 30 * 3600_000, NOW)).toBe("ontem");
    expect(relativeTime(NOW - 5 * 86400_000, NOW)).toBe("há 5 dias");
    expect(relativeTime(new Date(2026, 8, 1, 10).getTime(), NOW)).toBe("01/09/2026");
  });
  it("sem data válida mostra um traço e nunca fica negativo", () => {
    expect(relativeTime(0, NOW)).toBe("—");
    expect(relativeTime(Number.NaN, NOW)).toBe("—");
    expect(relativeTime(NOW + 99_999, NOW)).toBe("agora"); // relógio adiantado
  });
});

describe("auxiliares da tela de comandos", () => {
  it("nome do escopo: a conexão ou o aviso de removida", () => {
    const conns = [{ id: "a", name: "web-01" }];
    expect(scopeName("a", conns)).toBe("web-01");
    expect(scopeName("x", conns)).toBe("(conexão removida)");
  });
  it("a chave separa conexão e comando sem confundir", () => {
    expect(rowKey("a", "b c")).not.toBe(rowKey("a b", "c"));
  });
  it("nome do snippet: o comando em uma linha e encurtado", () => {
    expect(snippetNameFor("  ls   -la  ")).toBe("ls -la");
    const n = snippetNameFor("x".repeat(100), 20);
    expect([...n]).toHaveLength(20);
    expect(n.endsWith("…")).toBe(true);
  });
});
