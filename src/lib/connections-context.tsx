import { createContext, useContext } from "react";
import type { Connection } from "../types";

/** Consulta a conexão atual por id (os painéis do dockview não recebem edições por props). */
export type ConnectionLookup = (id: string) => Connection | undefined;

export const ConnectionsContext = createContext<ConnectionLookup>(() => undefined);
export const useConnectionLookup = () => useContext(ConnectionsContext);

/** Todas as conexões (lista plana), para escolher a origem de um painel de arquivos. */
export const ConnectionListContext = createContext<Connection[]>([]);
export const useConnectionList = () => useContext(ConnectionListContext);
