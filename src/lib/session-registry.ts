import type { SessionState } from "./session";

/**
 * Fase de cada sessão aberta, por id de painel. Os painéis do dockview não repassam o estado do
 * terminal para a aba, e guardar isso em `params` mexeria no layout salvo a cada oscilação de rede.
 */
const phases = new Map<string, () => SessionState["phase"]>();

export function registerSession(panelId: string, phase: () => SessionState["phase"]): () => void {
  phases.set(panelId, phase);
  return () => {
    if (phases.get(panelId) === phase) phases.delete(panelId);
  };
}

export const sessionPhase = (panelId: string): SessionState["phase"] | undefined => phases.get(panelId)?.();
