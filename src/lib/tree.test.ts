import { describe, expect, it } from "vitest";
import { addNode, connectionsIn, defaultParent, deleteNode, foldersIn, listFolders, moveNode, parentOf, updateNode } from "./tree";
import type { Connection, Folder, Node } from "../types";

const c = (id: string): Connection => ({
  kind: "connection", id, name: id, host: "h", port: 22, user: "u",
  protocol: "ssh2", description: "", panel: "", use_agent: false,
});
const f = (id: string, children: (Connection | Folder)[]): Folder => ({ kind: "folder", id, name: id, children });

describe("tree", () => {
  it("move conexão para outra pasta", () => {
    const tree = [f("a", [c("1"), c("2")]), f("b", [])];
    const out = moveNode(tree, "1", "b", 0);
    expect(connectionsIn(out[0]).map((x) => x.id)).toEqual(["2"]);
    expect(connectionsIn(out[1]).map((x) => x.id)).toEqual(["1"]);
  });
  it("não move pasta para dentro de si mesma", () => {
    const tree = [f("a", [f("b", [])])];
    expect(moveNode(tree, "a", "b", 0)).toBe(tree);
  });
  it("adiciona, edita e remove", () => {
    let tree: Node[] = [f("a", [c("1")]), f("b", [])];
    tree = addNode(tree, "b", c("2"));
    expect(connectionsIn(tree[1]).map((x) => x.id)).toEqual(["2"]);
    tree = updateNode(tree, { ...c("2"), name: "novo" });
    expect(connectionsIn(tree[1])[0].name).toBe("novo");
    expect(parentOf(tree, "2")).toBe("b");
    expect(parentOf(addNode(tree, null, c("3")), "3")).toBeNull();
    tree = deleteNode(tree, "1");
    expect(connectionsIn(tree[0])).toHaveLength(0);
  });
  it("renomear pasta preserva filhos", () => {
    const tree = [f("a", [c("1")])];
    const out = updateNode(tree, { kind: "folder", id: "a", name: "Renomeada", children: [] });
    expect(out[0].name).toBe("Renomeada");
    expect(connectionsIn(out[0])).toHaveLength(1);
  });
  it("lista pastas com profundidade e exclui a subárvore", () => {
    const tree: Node[] = [f("a", [f("b", [c("1")]), c("2")]), f("z", [])];
    expect(listFolders(tree)).toEqual([
      { id: "a", name: "a", depth: 0 },
      { id: "b", name: "b", depth: 1 },
      { id: "z", name: "z", depth: 0 },
    ]);
    expect(listFolders(tree, "a").map((x) => x.id)).toEqual(["z"]);
  });
  it("pasta padrão para itens novos", () => {
    const tree: Node[] = [f("a", [c("1")]), c("2")];
    expect(defaultParent(tree, null)).toBeNull();
    expect(defaultParent(tree, "a")).toBe("a");
    expect(defaultParent(tree, "1")).toBe("a");
    expect(defaultParent(tree, "2")).toBeNull();
  });
  it("foldersIn lista a pasta e as de dentro, e nada para conexões", () => {
    const tree = f("a", [f("b", [c("1"), f("d", [])]), c("2"), f("e", [])]);
    expect(foldersIn(tree)).toEqual(["a", "b", "d", "e"]);
    expect(foldersIn(c("1"))).toEqual([]);
    expect(foldersIn(f("vazia", []))).toEqual(["vazia"]);
  });
});
