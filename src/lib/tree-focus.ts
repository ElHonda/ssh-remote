import type { Folder, Node } from "../types";
import { findNode } from "./tree";

/**
 * Pasta em evidência na árvore (#41): a árvore passa a mostrar só o conteúdo de uma pasta. É só uma visão, uma
 * escolha deste computador (como a barra lateral mínima): nunca entra nas conexões salvas nem na sincronização.
 */
const KEY = "sshr.tree.focus";

export function lastFocus(): string | null {
  try {
    return localStorage.getItem(KEY) || null;
  } catch {
    return null;
  }
}

export function rememberFocus(id: string | null): void {
  try {
    if (id) localStorage.setItem(KEY, id);
    else localStorage.removeItem(KEY);
  } catch { /* sem armazenamento: só não lembra */ }
}

/** O id só vale se ainda for uma pasta; se foi apagada ou virou outra coisa, volta à raiz (null). */
export function resolveFocus(nodes: Node[], id: string | null): string | null {
  if (!id) return null;
  return findNode(nodes, id)?.kind === "folder" ? id : null;
}

/** Pastas do caminho da raiz até `id`, inclusive (vazio se não existir ou não for pasta). */
export function pathTo(nodes: Node[], id: string | null): Folder[] {
  if (!id) return [];
  const walk = (list: Node[], acc: Folder[]): Folder[] | null => {
    for (const n of list) {
      if (n.kind !== "folder") continue;
      const here = [...acc, n];
      if (n.id === id) return here;
      const r = walk(n.children, here);
      if (r) return r;
    }
    return null;
  };
  return walk(nodes, []) ?? [];
}

/** O que a árvore mostra: a raiz, ou os filhos da pasta em foco. */
export function viewNodes(nodes: Node[], focusId: string | null): Node[] {
  const id = resolveFocus(nodes, focusId);
  if (!id) return nodes;
  const f = findNode(nodes, id);
  return f?.kind === "folder" ? f.children : nodes;
}

/** Soltar na raiz da visão é soltar na pasta em foco (o `parentId` da árvore é relativo ao que ela mostra). */
export function realParent(parentId: string | null, focusId: string | null): string | null {
  return parentId ?? focusId;
}

/** Pasta acima da pasta em foco (null = raiz). */
export function focusParent(nodes: Node[], focusId: string | null): string | null {
  const p = pathTo(nodes, focusId);
  return p.length >= 2 ? p[p.length - 2].id : null;
}
