import { useEffect, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { api, asCmdError } from "../lib/api";
import { useConfirm } from "../lib/confirm-context";
import { syncLines } from "../lib/format";
import type { SyncReport, SyncStatus } from "../types";

interface Props {
  /** Pede o desbloqueio do cofre (a senha de sincronização fica nele). */
  ensureVault: () => Promise<boolean>;
  /** Recarrega as conexões depois de sincronizar. */
  onSynced: () => Promise<void>;
}

export function SyncSection({ ensureVault, onSynced }: Props) {
  const confirm = useConfirm();
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [dir, setDir] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<SyncReport | null>(null);

  useEffect(() => { void api.syncStatus().then(setStatus).catch(() => setStatus(null)); }, []);

  const fail = (raw: unknown) => {
    const e = asCmdError(raw);
    setError(e.kind === "message" ? e.message : e.kind === "vault_locked" ? "Desbloqueie o cofre para continuar" : e.kind);
  };

  const enable = async () => {
    setError(null);
    if (!(await ensureVault())) { setError("Desbloqueie o cofre para continuar"); return; }
    setBusy(true);
    try {
      setStatus(await api.syncSetup(dir, password));
      setPassword("");
    } catch (e) { fail(e); } finally { setBusy(false); }
  };

  const syncNow = async () => {
    setError(null);
    setReport(null);
    if (!(await ensureVault())) { setError("Desbloqueie o cofre para continuar"); return; }
    setBusy(true);
    try {
      const r = await api.syncNow();
      setReport(r);
      setStatus(await api.syncStatus());
      await onSynced();
    } catch (e) { fail(e); } finally { setBusy(false); }
  };

  const disable = async () => {
    const ok = (await confirm({
      tone: "danger", title: "Desligar a sincronização?",
      message: <>Este computador deixa de usar a pasta compartilhada. O arquivo na pasta e as suas conexões <b>não são apagados</b>.</>,
      confirmLabel: "Desligar",
    })).ok;
    if (!ok) return;
    try { await api.syncDisable(); setStatus(await api.syncStatus()); setReport(null); setError(null); } catch (e) { fail(e); }
  };

  if (!status) return null;
  return (
    <section>
      <h4>Sincronização entre máquinas</h4>
      {!status.configured ? (
        <>
          <p className="hint">
            Mantém as conexões (e as senhas do cofre) iguais em vários computadores usando uma <b>pasta compartilhada</b> (Dropbox, OneDrive, Syncthing, pasta de rede…).
            O aplicativo grava ali <b>um único arquivo cifrado</b> pela senha de sincronização; sem ela, ninguém o lê.
          </p>
          <div className="fld">
            <span className="lbl">Pasta compartilhada</span>
            <div className="grid2 keyrow">
              <input readOnly aria-label="Pasta de sincronização" value={dir} placeholder="Escolha a pasta…" />
              <button type="button" onClick={async () => {
                const p = await openDialog({ directory: true, multiple: false, title: "Pasta de sincronização" });
                if (typeof p === "string") setDir(p);
              }}>Escolher…</button>
            </div>
          </div>
          <label>Senha de sincronização
            <input type="password" aria-label="Senha de sincronização" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          <p className="hint">Use a <b>mesma senha</b> em todos os computadores. Ela fica guardada no cofre deste computador; <b>se você a perder, o arquivo não pode ser recuperado</b>.</p>
          <div><button type="button" disabled={busy || !dir || !password} onClick={() => void enable()}>Ligar sincronização</button></div>
        </>
      ) : (
        <>
          <div className="fld">
            <span className="lbl">Pasta compartilhada</span>
            <input readOnly aria-label="Pasta de sincronização" value={status.dir} />
            {!status.dir_ok && <p className="error" role="alert">A pasta não está disponível agora (disco desconectado?).</p>}
          </div>
          <p className="hint" role="status">{status.last_sync ? `Última sincronização: ${status.last_sync}` : "Ainda não sincronizou."}</p>
          <div className="log-actions">
            <button type="button" disabled={busy || !status.dir_ok} onClick={() => void syncNow()}>Sincronizar agora</button>
            <button type="button" disabled={busy} onClick={() => void disable()}>Desligar…</button>
          </div>
        </>
      )}
      {report && (
        <div className="sync-report" role="status" aria-label="Resultado da sincronização">
          <ul>{syncLines(report.summary).map((l) => <li key={l}>{l}</li>)}</ul>
          {report.summary.conflicts.length > 0 && (
            <>
              <p className="hint"><b>Decisões automáticas</b> (nada foi perdido):</p>
              <ul>{report.summary.conflicts.map((c) => <li key={c}>{c}</li>)}</ul>
            </>
          )}
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <p className="hint">
        Sincroniza <b>conexões, pastas e senhas</b>. Quem mudou só de um lado vence; se os dois lados mudaram a mesma conexão, fica a versão deste computador e a outra vira uma cópia
        «(outra máquina)». Preferências, histórico, snippets e logs <b>não</b> são sincronizados. Os scripts de inicialização <b>são</b> (e você é avisado quando um vem de fora).
      </p>
    </section>
  );
}
