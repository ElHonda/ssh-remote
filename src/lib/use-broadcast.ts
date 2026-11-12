import { useSyncExternalStore } from "react";
import { broadcast } from "./broadcast";

/** Ids dos painéis em transmissão (atualiza a tela quando a transmissão muda). */
export const useBroadcastMembers = (): readonly string[] => useSyncExternalStore(broadcast.subscribe, broadcast.getSnapshot);
