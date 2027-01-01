import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Connection, Folder, Node } from "../types";
import { focusParent, lastFocus, pathTo, realParent, rememberFocus, resolveFocus, viewNodes } from "./tree-focus";

const c = (id: string): Connection => ({ kind: "connection", id, name: id, host: "h", port: 22, user: "u", protocol: "ssh2", description: "", panel: "", use_agent: false });
const f = (id: string, children: Node[]): Folder => ({ kind: "folder", id, name: id, children });
const tree: Node[] = [f("prod", [c("web"), f("db", [c("pg")])]), f("hml", [c("app")]), c("bastiao")];

describe("pasta em evidência", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("sem foco mostra a raiz; com foco, o conteúdo da pasta", () => {
    expect(viewNodes(tree, null)).toBe(tree);
    expect(viewNodes(tree, "prod").map((n) => n.id)).toEqual(["web", "db"]);
    expect(viewNodes(tree, "db").map((n) => n.id)).toEqual(["pg"]);
  });

  it("foco que sumiu ou não é pasta volta à raiz", () => {
    expect(resolveFocus(tree, "nada")).toBeNull();
    expect(resolveFocus(tree, "web")).toBeNull();
    expect(resolveFocus(tree, "prod")).toBe("prod");
    expect(viewNodes(tree, "web")).toBe(tree);
  });

  it("o caminho vai da raiz até a pasta em foco", () => {
    expect(pathTo(tree, "db").map((p) => p.id)).toEqual(["prod", "db"]);
    expect(pathTo(tree, null)).toEqual([]);
    expect(pathTo(tree, "web")).toEqual([]);
  });

  it("subir um nível leva à pasta de cima, ou à raiz", () => {
    expect(focusParent(tree, "db")).toBe("prod");
    expect(focusParent(tree, "prod")).toBeNull();
    expect(focusParent(tree, null)).toBeNull();
  });

  it("soltar na raiz da visão cai na pasta em foco", () => {
    expect(realParent(null, "prod")).toBe("prod");
    expect(realParent("db", "prod")).toBe("db");
    expect(realParent(null, null)).toBeNull();
  });

  it("lembra o foco e esquece ao voltar à raiz", () => {
    expect(lastFocus()).toBeNull();
    rememberFocus("prod");
    expect(lastFocus()).toBe("prod");
    rememberFocus(null);
    expect(lastFocus()).toBeNull();
  });
});
