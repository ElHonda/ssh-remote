import { createContext, useContext } from "react";
import type { Connection } from "../types";

/** Consulta a conexão atual por id (os painéis do dockview não recebem edições por props). */
export type ConnectionLookup = (id: string) => Connection | undefined;

export const ConnectionsContext = createContext<ConnectionLookup>(() => undefined);
export const useConnectionLookup = () => useContext(ConnectionsContext);
