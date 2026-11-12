/** O que a regra precisa de um elemento (facilita o teste sem DOM). */
export interface ClosestLike {
  closest(selector: string): unknown;
}

/**
 * O menu de contexto nativo do WebView (Voltar, Atualizar, Salvar como, Imprimir, Inspecionar…) não
 * tem função num app: só sobrevive nos campos de texto, onde o menu de edição (copiar, colar,
 * recortar) é o comportamento esperado. Qualquer outro lugar ou abre um menu próprio do app ou
 * não abre nada. O terminal tem menu próprio, e o `textarea` escondido do xterm não conta como campo.
 */
export function shouldBlockNativeMenu(target: ClosestLike | null | undefined): boolean {
  if (!target || typeof target.closest !== "function") return true;
  if (target.closest(".xterm")) return true;
  return !target.closest("input, textarea, [contenteditable=true], [contenteditable='']");
}
