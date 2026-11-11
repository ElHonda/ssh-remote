/**
 * Arrastar da árvore para a área de painéis. O react-arborist usa o backend HTML5 do react-dnd, que
 * não deixa o id do nó em `dataTransfer`; marcamos o arrasto por conta própria.
 * `types` é legível durante o arrasto (o conteúdo só no drop), por isso o MIME serve para aceitar o
 * alvo e `current` guarda o id para o drop.
 */
export const TREE_NODE_MIME = "application/x-sshr-node";

let current: string | null = null;

/**
 * O react-dnd marca `dropEffect = "none"` ao passar por alvos que ele não conhece, e o navegador
 * cancela o drop mesmo que o dockview tenha aceitado o arrasto. Como este listener nasce no início
 * do arrasto (depois do listener global do react-dnd), roda por último e devolve o efeito certo.
 */
function restoreDropEffect(e: DragEvent) {
  if (!e.defaultPrevented || !e.dataTransfer || !treeDragId(e)) return;
  e.dataTransfer.dropEffect = e.dataTransfer.effectAllowed === "copy" ? "copy" : "move";
}

export function startTreeDrag(e: { dataTransfer: DataTransfer }, nodeId: string) {
  current = nodeId;
  window.addEventListener("dragover", restoreDropEffect);
  try {
    e.dataTransfer.setData(TREE_NODE_MIME, nodeId);
  } catch {
    /* alguns webviews recusam MIME desconhecido; `current` basta */
  }
}

export function endTreeDrag() {
  current = null;
  window.removeEventListener("dragover", restoreDropEffect);
}

/** Id do nó sendo arrastado da árvore, se o evento for desse tipo de arrasto. */
export function treeDragId(e: DragEvent): string | null {
  const types = e.dataTransfer?.types;
  if (!current || !types || !Array.from(types).includes(TREE_NODE_MIME)) return null;
  return current;
}
