import { api, asCmdError } from "./api";
import type { CmdError, PromptRequest } from "../types";

/** Como o painel conversa com o usuário durante a conexão. */
export interface OpenUi {
  /** Primeira conexão com o host: o usuário confere a impressão digital e confia (ou não). */
  confirmTrust(host: string, port: number, fingerprint: string): Promise<boolean>;
  askPassphrase(path: string): Promise<string | null>;
  askPrompt(request: PromptRequest): Promise<string[] | null>;
}

const MAX_ROUNDS = 3;

/** Texto para o usuário de um erro do backend. */
export function describeError(e: CmdError): string {
  switch (e.kind) {
    case "host_key_changed": return "A chave do servidor mudou desde a última conexão. Por segurança, não conectei.";
    case "host_key_unknown": return "Servidor desconhecido: a chave não foi aceita.";
    case "vault_locked": return "O cofre de senhas está bloqueado. Desbloqueie-o e tente de novo.";
    case "auth_failed": return "O servidor recusou as credenciais.";
    case "auth_cancelled": return "Autenticação cancelada.";
    case "passphrase_required": return "A chave privada pede uma passphrase.";
    case "message": return e.message;
  }
}

export const errorText = (e: unknown): string => describeError(asCmdError(e));

/**
 * Abre uma sessão SFTP da conexão, tratando host desconhecido (confia e repete) e chave com passphrase
 * (pergunta e repete). Devolve a pasta inicial; qualquer outro erro sobe para quem chamou.
 */
export async function openSftp(connId: string, sftpId: string, ui: OpenUi, isLive: () => boolean = () => true): Promise<string> {
  let passphrase: string | undefined;
  for (let round = 0; ; round++) {
    try {
      return await api.sftpOpen(connId, sftpId, passphrase, (req) => ui.askPrompt(req));
    } catch (e) {
      const err = asCmdError(e);
      if (!isLive()) throw e;
      if (err.kind === "host_key_unknown" && round < MAX_ROUNDS) {
        if (!(await ui.confirmTrust(err.host, err.port, err.fingerprint))) throw e;
        await api.trustHost(err.host, err.port, err.fingerprint);
        continue;
      }
      if (err.kind === "passphrase_required" && round < MAX_ROUNDS) {
        const v = await ui.askPassphrase(err.path);
        if (v === null) throw e;
        passphrase = v;
        continue;
      }
      throw e;
    }
  }
}
