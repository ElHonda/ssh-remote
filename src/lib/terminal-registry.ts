/** Comandos que cada terminal aberto expõe ao app (para os atalhos globais agirem no terminal ativo). */
export interface TerminalCommands {
  openSearch: () => void;
  focus: () => void;
  hasSelection: () => boolean;
  copySelection: () => Promise<void>;
  /** Cola o que está na área de transferência (com o modo de colagem do terminal, se o programa o usa). */
  paste: () => Promise<void>;
  selectAll: () => void;
  /** Envia texto à sessão como se fosse colado (e Enter, se `run`). false = sessão não conectada. */
  sendText: (text: string, run: boolean) => boolean;
  /** Pasta atual do shell, se o servidor a informa (OSC 7); null = desconhecida. */
  cwd: () => string | null;
  /** Um programa de tela cheia (vim, htop, mc…) está usando o terminal? */
  alternateScreen: () => boolean;
  /** Abre a lista de túneis da sessão (mesmo painel do selo ⇄). */
  openTunnels: () => void;
}

const terminals = new Map<string, TerminalCommands>();

export function registerTerminal(panelId: string, cmds: TerminalCommands): () => void {
  terminals.set(panelId, cmds);
  return () => {
    if (terminals.get(panelId) === cmds) terminals.delete(panelId);
  };
}

export const terminalCommands = (panelId: string): TerminalCommands | undefined => terminals.get(panelId);
