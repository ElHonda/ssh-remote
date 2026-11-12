/** Como o mouse se comporta no terminal (preferência "Mouse no terminal"). */
export type TerminalMouseMode = "menu" | "putty" | "windows";

export const MOUSE_MODES: readonly { id: TerminalMouseMode; label: string; hint: string }[] = [
  { id: "menu", label: "Menu", hint: "O botão direito abre o menu com Copiar, Colar e as demais ações." },
  { id: "putty", label: "Estilo mRemoteNG/PuTTY", hint: "Selecionar o texto já copia; o botão direito cola." },
  { id: "windows", label: "Estilo Windows Terminal", hint: "O botão direito copia se houver seleção; sem seleção, cola." },
];

export const isMouseMode = (v: unknown): v is TerminalMouseMode => v === "menu" || v === "putty" || v === "windows";

/**
 * O modo que vale para um terminal: o da **própria conexão** se ela tiver escolhido um; senão o global.
 * Um valor desconhecido (arquivo de uma versão futura) cai no global.
 */
export function effectiveMouseMode(own: unknown, global: TerminalMouseMode): TerminalMouseMode {
  return isMouseMode(own) ? own : global;
}

export type RightClickAction = "menu" | "paste" | "copy";

/**
 * O que o botão direito faz. **Shift + botão direito sempre abre o menu completo**, em qualquer
 * modo, para Duplicar, Buscar e Fechar aba nunca ficarem inacessíveis.
 */
export function rightClickAction(mode: TerminalMouseMode, ctx: { hasSelection: boolean; shift: boolean }): RightClickAction {
  if (ctx.shift || mode === "menu") return "menu";
  if (mode === "putty") return "paste";
  return ctx.hasSelection ? "copy" : "paste"; // windows
}

/** Selecionar copia sozinho (só no estilo PuTTY/mRemoteNG). */
export const copiesOnSelect = (mode: TerminalMouseMode): boolean => mode === "putty";
