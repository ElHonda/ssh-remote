import { createContext, useContext } from "react";

/** Ações da área de painéis que o cabeçalho de cada grupo (dockview) precisa chamar no App. */
export interface DockActions {
  /** Abre outra sessão da mesma conexão como nova aba do grupo `groupId`. */
  duplicateSession: (connId: string, groupId: string) => void;
}

export const DockActionsContext = createContext<DockActions>({ duplicateSession: () => undefined });
export const useDockActions = () => useContext(DockActionsContext);
