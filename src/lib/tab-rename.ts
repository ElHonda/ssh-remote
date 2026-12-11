/**
 * Qual aba está sendo renomeada (no próprio título). Um estado só, global: o menu da aba, o duplo clique e o F2
 * pedem a edição e a aba correspondente mostra o campo. Fica fora do React para valer também nas janelas separadas.
 */
let current: string | null = null;
const listeners = new Set<() => void>();

export const renamingTab = (): string | null => current;

export function startTabRename(panelId: string | null): void {
  if (current === panelId) return;
  current = panelId;
  listeners.forEach((l) => l());
}

export function subscribeTabRename(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** O F2 deve renomear a aba? Não, se o foco está num campo, na árvore, numa lista de arquivos ou num diálogo (eles têm o próprio F2). */
export function f2RenamesTab(target: EventTarget | null): boolean {
  const el = target instanceof Element ? target : null;
  if (!el) return true;
  if (el.closest(".xterm")) return true; // o campo escondido do xterm é um textarea, mas é o terminal
  return !el.closest('input, textarea, select, [contenteditable="true"], [role="tree"], [role="treeitem"], [role="grid"], [role="dialog"], [role="alertdialog"], .modal, .ctx-menu');
}
