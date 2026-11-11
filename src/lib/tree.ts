import type { Connection, Node } from "../types";

export function findConnection(nodes: Node[], id: string): Connection | undefined {
  for (const n of nodes) {
    if (n.kind === "connection" && n.id === id) return n;
    if (n.kind === "folder") {
      const r = findConnection(n.children, id);
      if (r) return r;
    }
  }
}

export function connectionsIn(node: Node): Connection[] {
  return node.kind === "connection" ? [node] : node.children.flatMap(connectionsIn);
}

function isDescendant(node: Node, id: string): boolean {
  return node.kind === "folder" && node.children.some((c) => c.id === id || isDescendant(c, id));
}

function remove(nodes: Node[], id: string): { rest: Node[]; removed?: Node } {
  let removed: Node | undefined;
  const rest: Node[] = [];
  for (const n of nodes) {
    if (n.id === id) {
      removed = n;
      continue;
    }
    if (n.kind === "folder") {
      const r = remove(n.children, id);
      if (r.removed) removed = r.removed;
      rest.push({ ...n, children: r.rest });
    } else rest.push(n);
  }
  return { rest, removed };
}

function insert(nodes: Node[], parentId: string | null, index: number, node: Node): Node[] {
  if (parentId === null) {
    const copy = [...nodes];
    copy.splice(index, 0, node);
    return copy;
  }
  return nodes.map((n) =>
    n.kind === "folder"
      ? n.id === parentId
        ? { ...n, children: insert(n.children, null, index, node) }
        : { ...n, children: insert(n.children, parentId, index, node) }
      : n,
  );
}

/** Move um nó para `parentId` (null = raiz) na posição `index`. Ignora mover pasta para dentro de si. */
export function moveNode(nodes: Node[], id: string, parentId: string | null, index: number): Node[] {
  const { rest, removed } = remove(nodes, id);
  if (!removed) return nodes;
  if (parentId === removed.id || isDescendant(removed, parentId ?? "")) return nodes;
  return insert(rest, parentId, index, removed);
}

export function findNode(nodes: Node[], id: string): Node | undefined {
  for (const n of nodes) {
    if (n.id === id) return n;
    if (n.kind === "folder") {
      const r = findNode(n.children, id);
      if (r) return r;
    }
  }
}

/** Adiciona `node` ao final da pasta `parentId` (null = raiz). */
export function addNode(nodes: Node[], parentId: string | null, node: Node): Node[] {
  if (parentId === null) return [...nodes, node];
  return nodes.map((n) =>
    n.kind === "folder"
      ? n.id === parentId
        ? { ...n, children: [...n.children, node] }
        : { ...n, children: addNode(n.children, parentId, node) }
      : n,
  );
}

/** Substitui o nó de mesmo id, preservando os filhos de pastas. */
export function updateNode(nodes: Node[], node: Node): Node[] {
  return nodes.map((n) => {
    if (n.id === node.id) return n.kind === "folder" && node.kind === "folder" ? { ...node, children: n.children } : node;
    return n.kind === "folder" ? { ...n, children: updateNode(n.children, node) } : n;
  });
}

export function deleteNode(nodes: Node[], id: string): Node[] {
  return remove(nodes, id).rest;
}

/** Id da pasta que contém `id` (null = raiz, undefined = não encontrado). */
export function parentOf(nodes: Node[], id: string, parent: string | null = null): string | null | undefined {
  for (const n of nodes) {
    if (n.id === id) return parent;
    if (n.kind === "folder") {
      const r = parentOf(n.children, id, n.id);
      if (r !== undefined) return r;
    }
  }
}

export interface FolderOption {
  id: string;
  name: string;
  depth: number;
}

/** Pastas em ordem de exibição, com profundidade; `excludeId` omite essa pasta e o que há dentro dela. */
export function listFolders(nodes: Node[], excludeId?: string, depth = 0): FolderOption[] {
  return nodes.flatMap((n) =>
    n.kind === "folder" && n.id !== excludeId
      ? [{ id: n.id, name: n.name, depth }, ...listFolders(n.children, excludeId, depth + 1)]
      : [],
  );
}

/** Pasta onde um item novo deve cair: a própria pasta, ou a pasta pai da conexão (null = raiz). */
export function defaultParent(nodes: Node[], selectedId: string | null): string | null {
  if (!selectedId) return null;
  const n = findNode(nodes, selectedId);
  if (!n) return null;
  return n.kind === "folder" ? n.id : (parentOf(nodes, n.id) ?? null);
}

/** Ids de todas as pastas do nó (ele próprio, se for pasta, e as de dentro). */
export function foldersIn(node: Node): string[] {
  return node.kind === "folder" ? [node.id, ...node.children.flatMap(foldersIn)] : [];
}

export interface Clone {
  node: Node;
  /** Segredos do cofre a copiar para o clone (`from` = chave antiga, `to` = chave nova). */
  secrets: { from: string; to: string }[];
}

/**
 * Duplica um nó (pasta: recursivamente) com ids novos. O clone tem o nome "… (cópia)" e fica sem
 * relação com o original: as senhas viram entradas novas no cofre (`secrets`) e jump hosts que
 * apontam para outra conexão DENTRO da mesma cópia passam a apontar para o clone correspondente.
 */
export function cloneNode(node: Node, suffix = " (cópia)"): Clone {
  const secrets: Clone["secrets"] = [];
  const idMap = new Map<string, string>();

  const copy = (n: Node, top: boolean): Node => {
    const id = crypto.randomUUID();
    idMap.set(n.id, id);
    const name = top ? n.name + suffix : n.name;
    if (n.kind === "connection") {
      const from = n.secret_ref;
      if (from) secrets.push({ from, to: id });
      return { ...n, id, name, secret_ref: from ? id : n.secret_ref, inherit: n.inherit ? { ...n.inherit } : n.inherit };
    }
    const auth = n.defaults?.auth;
    const from = auth?.secret_ref;
    if (from) secrets.push({ from, to: id });
    const defaults = n.defaults
      ? { ...n.defaults, ...(auth ? { auth: { ...auth, secret_ref: from ? id : auth.secret_ref } } : {}) }
      : n.defaults;
    return { ...n, id, name, defaults, children: n.children.map((c) => copy(c, false)) };
  };

  const remap = (n: Node): Node => {
    const j = n.kind === "connection" ? n.jump_host : n.defaults?.jump_host;
    const mapped = j ? idMap.get(j) : undefined;
    if (n.kind === "connection") return mapped ? { ...n, jump_host: mapped } : n;
    return {
      ...n,
      defaults: mapped && n.defaults ? { ...n.defaults, jump_host: mapped } : n.defaults,
      children: n.children.map(remap),
    };
  };

  return { node: remap(copy(node, true)), secrets };
}

/** Insere `node` logo depois do nó `afterId` (na mesma pasta). Se `afterId` não existe, devolve `nodes` (a mesma referência). */
export function insertAfter(nodes: Node[], afterId: string, node: Node): Node[] {
  const i = nodes.findIndex((n) => n.id === afterId);
  if (i >= 0) return [...nodes.slice(0, i + 1), node, ...nodes.slice(i + 1)];
  let found = false;
  const out = nodes.map((n) => {
    if (found || n.kind !== "folder") return n;
    const children = insertAfter(n.children, afterId, node);
    if (children === n.children) return n;
    found = true;
    return { ...n, children };
  });
  return found ? out : nodes;
}
