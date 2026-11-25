import type { SessionState } from "./session";
import type { Settings } from "../types";

/** Só uma sessão conectada tem algo a perder: abas encerradas, caídas ou com falha fecham direto. */
export function shouldConfirmClose(phase: SessionState["phase"] | undefined, settings: Pick<Settings, "confirm_close_session">): boolean {
  return settings.confirm_close_session && phase === "connected";
}

/** Fechar a janela do app: pergunta se o aviso está ligado e há ao menos uma sessão conectada. */
export function shouldConfirmCloseWindow(
  connectedCount: number,
  settings: Pick<Settings, "confirm_close_session">,
): boolean {
  return settings.confirm_close_session && connectedCount > 0;
}

/** Título da aba: o nome dado pelo usuário (se houver) ou o da conexão. */
export function tabTitle(connectionName: string, customTitle?: string | null): string {
  const custom = customTitle?.trim();
  return custom ? custom : connectionName;
}

/** Nome digitado ao renomear: sem espaços nas pontas; vazio = voltar ao nome da conexão. */
export function normalizeCustomTitle(input: string): string | null {
  const t = input.trim();
  return t === "" ? null : t.slice(0, 80);
}
