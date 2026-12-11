import { describe, expect, it } from "vitest";
import { addNode, cloneNode, insertAfter, connectionsIn, defaultParent, deleteNode, foldersIn, listFolders, moveNode, parentOf, updateNode } from "./tree";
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

describe("cloneNode", () => {
  it("duplica uma conexão com id novo, sufixo no nome e mesmo host", () => {
    const orig = { ...c("a"), host: "srv", name: "Web" };
    const { node, secrets } = cloneNode(orig);
    expect(node.id).not.toBe("a");
    expect(node.name).toBe("Web (cópia)");
    expect(node.kind === "connection" && node.host).toBe("srv");
    expect(secrets).toEqual([]);
    expect(orig.name).toBe("Web"); // o original não muda
  });

  it("aponta o segredo para o id novo e pede a cópia no cofre", () => {
    const { node, secrets } = cloneNode({ ...c("a"), secret_ref: "a" });
    expect(node.kind === "connection" && node.secret_ref).toBe(node.id);
    expect(secrets).toEqual([{ from: "a", to: node.id }]);
  });

  it("não compartilha o objeto `inherit` com o original", () => {
    const orig = { ...c("a"), inherit: { user: true, port: false, auth: false, jump_host: false, auto_reconnect: false, startup_script: false, terminal_scheme: false, host: false } };
    const { node } = cloneNode(orig);
    expect(node.kind === "connection" && node.inherit).toEqual(orig.inherit);
    expect(node.kind === "connection" && node.inherit).not.toBe(orig.inherit);
  });

  it("duplica pasta recursivamente (só a raiz ganha o sufixo) e com ids todos novos", () => {
    const tree = f("p", [c("x"), f("q", [c("y")])]);
    const { node } = cloneNode(tree);
    const ids = (n: Node): string[] => [n.id, ...(n.kind === "folder" ? n.children.flatMap(ids) : [])];
    const old = new Set(ids(tree));
    expect(ids(node).every((id) => !old.has(id))).toBe(true);
    expect(new Set(ids(node)).size).toBe(4);
    expect(node.name).toBe("p (cópia)");
    expect(node.kind === "folder" && node.children.map((n) => n.name)).toEqual(["x", "q"]);
  });

  it("copia o segredo padrão da pasta para a pasta nova", () => {
    const folder: Folder = { ...f("p", []), defaults: { auth: { method: "password", secret_ref: "p" } } };
    const { node, secrets } = cloneNode(folder);
    expect(node.kind === "folder" && node.defaults?.auth?.secret_ref).toBe(node.id);
    expect(secrets).toEqual([{ from: "p", to: node.id }]);
  });

  it("jump host que aponta para dentro da cópia passa a apontar para o clone; para fora, não muda", () => {
    const tree = f("p", [c("bastion"), { ...c("alvo"), jump_host: "bastion" }, { ...c("outro"), jump_host: "fora" }]);
    const { node } = cloneNode(tree);
    if (node.kind !== "folder") throw new Error();
    const [b, alvo, outro] = node.children as Connection[];
    expect(alvo.jump_host).toBe(b.id);
    expect(outro.jump_host).toBe("fora");
  });
});

describe("insertAfter", () => {
  it("insere logo depois do irmão, na mesma pasta", () => {
    const tree: Node[] = [c("a"), f("p", [c("x"), c("y")]), c("z")];
    const out = insertAfter(tree, "x", c("novo"));
    expect((out[1] as Folder).children.map((n) => n.id)).toEqual(["x", "novo", "y"]);
    expect(out.map((n) => n.id)).toEqual(["a", "p", "z"]);
    expect(insertAfter(tree, "a", c("n")).map((n) => n.id)).toEqual(["a", "n", "p", "z"]);
  });

  it("devolve a mesma referência quando o irmão não existe", () => {
    const tree: Node[] = [c("a")];
    expect(insertAfter(tree, "nada", c("n"))).toBe(tree);
  });
});
