/** Comandos que cada terminal aberto expõe ao app (para os atalhos globais agirem no terminal ativo). */
export interface TerminalCommands {
  openSearch: () => void;
  focus: () => void;
  hasSelection: () => boolean;
  copySelection: () => Promise<void>;
  /** Cola o que está na área de transferência (com o modo de colagem do terminal, se o programa o usa). */
  paste: () => Promise<void>;
  selectAll: () => void;
}

const terminals = new Map<string, TerminalCommands>();

export function registerTerminal(panelId: string, cmds: TerminalCommands): () => void {
  terminals.set(panelId, cmds);
  return () => {
    if (terminals.get(panelId) === cmds) terminals.delete(panelId);
  };
}

export const terminalCommands = (panelId: string): TerminalCommands | undefined => terminals.get(panelId);
