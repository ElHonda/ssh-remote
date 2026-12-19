import { createContext, useContext } from "react";
import type { Forward } from "../types";

/** Ações da área de painéis que o cabeçalho e as abas (dockview) precisam chamar no App. */
export interface DockActions {
  /** Abre outra sessão da mesma conexão como nova aba do grupo `groupId`. */
  duplicateSession: (connId: string, groupId: string) => void;
  /** Fecha a aba, pedindo confirmação se a sessão estiver ativa e o aviso ligado. */
  closeTab: (panelId: string) => void;
  /** Menu de contexto da aba (renomear, duplicar, fechar) na posição do ponteiro. */
  openTabMenu: (panelId: string, x: number, y: number, doc?: Document) => void;
  /** Menu de contexto do terminal (copiar, colar, buscar, duplicar, fechar). */
  openTerminalMenu: (panelId: string, x: number, y: number, doc?: Document) => void;
  /** Mensagem na barra de status (ex.: a janela separada não abriu). */
  notify: (text: string, tone?: "info" | "ok" | "error") => void;
  /** Uma janela separada abriu: aplica o tema do app a ela (e de novo quando terminar de carregar). */
  popoutOpened: (win: Window, id: string) => void;
  /** Abre a paleta de snippets. */
  openSnippets: () => void;
  /** Abre a janela de transmissão de digitação. */
  openBroadcast: () => void;
  /** Prepara uma conexão para abrir (desbloqueia o cofre se ela usa senha). false = não deu. */
  prepareConnection: (connId: string) => Promise<boolean>;
  /** Cor de destaque (hex) da conexão da aba, própria ou herdada da pasta. */
  colorOf: (connId: string) => string | undefined;
  /** Esquema de cores do terminal da conexão (efetivo, com herança); "" = o das Preferências. */
  schemeOf: (connId: string) => string;
  /** Dá à aba o nome digitado (em branco volta ao nome da conexão). */
  renameTab: (panelId: string, input: string) => void;
  /** Túneis salvos na conexão. */
  savedForwards: (connId: string) => Forward[] | undefined;
  /** Grava um túnel (aberto só para a sessão) na conexão. Devolve o motivo se não der, ou null. */
  saveForward: (connId: string, forward: Forward) => string | null;
}

const noop = () => undefined;
export const DockActionsContext = createContext<DockActions>({ duplicateSession: noop, closeTab: noop, openTabMenu: noop, openTerminalMenu: noop, openBroadcast: noop, openSnippets: noop, notify: noop, popoutOpened: noop, colorOf: () => undefined, schemeOf: () => "", renameTab: noop, savedForwards: () => undefined, saveForward: () => null, prepareConnection: async () => true });
export const useDockActions = () => useContext(DockActionsContext);
