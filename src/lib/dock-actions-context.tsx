import { createContext, useContext } from "react";

/** Ações da área de painéis que o cabeçalho e as abas (dockview) precisam chamar no App. */
export interface DockActions {
  /** Abre outra sessão da mesma conexão como nova aba do grupo `groupId`. */
  duplicateSession: (connId: string, groupId: string) => void;
  /** Fecha a aba, pedindo confirmação se a sessão estiver ativa e o aviso ligado. */
  closeTab: (panelId: string) => void;
  /** Menu de contexto da aba (renomear, duplicar, fechar) na posição do ponteiro. */
  openTabMenu: (panelId: string, x: number, y: number) => void;
  /** Menu de contexto do terminal (copiar, colar, buscar, duplicar, fechar). */
  openTerminalMenu: (panelId: string, x: number, y: number) => void;
  /** Abre a paleta de snippets. */
  openSnippets: () => void;
  /** Abre a janela de transmissão de digitação. */
  openBroadcast: () => void;
  /** Cor de destaque (hex) da conexão da aba, própria ou herdada da pasta. */
  colorOf: (connId: string) => string | undefined;
}

const noop = () => undefined;
export const DockActionsContext = createContext<DockActions>({ duplicateSession: noop, closeTab: noop, openTabMenu: noop, openTerminalMenu: noop, openBroadcast: noop, openSnippets: noop, colorOf: () => undefined });
export const useDockActions = () => useContext(DockActionsContext);
