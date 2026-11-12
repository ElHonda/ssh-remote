/** Comandos que cada terminal aberto expõe ao app (para os atalhos globais agirem no terminal ativo). */
export interface TerminalCommands {
  openSearch: () => void;
  focus: () => void;
}

const terminals = new Map<string, TerminalCommands>();

export function registerTerminal(panelId: string, cmds: TerminalCommands): () => void {
  terminals.set(panelId, cmds);
  return () => {
    if (terminals.get(panelId) === cmds) terminals.delete(panelId);
  };
}

export const terminalCommands = (panelId: string): TerminalCommands | undefined => terminals.get(panelId);
