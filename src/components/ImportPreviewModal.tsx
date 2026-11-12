import type { ImportPreview, MergeMode } from "../types";
import { isNoop, plural, summaryLines } from "../lib/format";
import { useHelp } from "../lib/help-context";

interface Props {
  /** De onde vem a importação (muda o título, o texto e o que o relatório mostra). */
  source: "mremoteng" | "sshconfig" | "native";
  preview: ImportPreview;
  mode: MergeMode;
  busy: boolean;
  onMode: (m: MergeMode) => void;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ImportPreviewModal({ source, preview, mode, busy, onMode, onConfirm, onCancel }: Props) {
  const { report, summary } = preview;
  const help = useHelp();
  const lines = summaryLines(summary);
  const noop = isNoop(summary);
  const title = source === "sshconfig" ? "Importar do ~/.ssh/config" : source === "native" ? "Importar conexões do SSH Remote" : "Importar do mRemoteNG";
  const warnings = report.warnings ?? [];
  return (
    <div className="modal-backdrop">
      <div className="modal wide" role="dialog" aria-label={title}>
        <h3>{title}</h3>
        <p className="hint">
          {source === "sshconfig"
            ? `O arquivo define ${plural(report.imported, "host (vira uma conexão)", "hosts (viram conexões)")}, agrupados na pasta “~/.ssh/config”`
            : source === "native"
              ? `A exportação tem ${plural(report.imported, "conexão", "conexões")}. As senhas não vêm no arquivo: depois de importar, informe-as em Editar`
              : `O arquivo tem ${plural(report.imported, "conexão SSH", "conexões SSH")}`}
          {report.skipped_non_ssh ? `; ${plural(report.skipped_non_ssh, "não-SSH ignorada", "não-SSH ignoradas")}` : ""}
          {report.unsupported_ssh1 ? `; ${plural(report.unsupported_ssh1, "SSH-1 (não conecta)", "SSH-1 (não conectam)")}` : ""}
          {report.folder_defaults ? `; ${plural(report.folder_defaults, "pasta com padrões herdáveis", "pastas com padrões herdáveis")}` : ""}.
        </p>

        <div className="seg stack-seg" role="radiogroup" aria-label="Modo de importação">
          <button type="button" role="radio" aria-checked={mode === "add_only"} className={mode === "add_only" ? "on" : ""} disabled={busy} onClick={() => onMode("add_only")}>
            Só adicionar o novo
          </button>
          <button type="button" role="radio" aria-checked={mode === "add_and_update"} className={mode === "add_and_update" ? "on" : ""} disabled={busy} onClick={() => onMode("add_and_update")}>
            Adicionar e atualizar
          </button>
        </div>
        <p className="hint">
          {mode === "add_only"
            ? "O que já existe aqui não é tocado. Seguro para reimportar o mesmo arquivo."
            : "Itens que já existem recebem nome, endereço, porta, usuário e herança do arquivo. Chave, agente, jump host e reconexão automática daqui são mantidos."}
        </p>

        <div className="import-summary" aria-live="polite">
          {busy ? <p className="hint">Calculando…</p> : noop ? (
            <p>Nada a importar: tudo o que está no arquivo já existe{mode === "add_only" ? "" : " e está igual"}.</p>
          ) : (
            <ul>{lines.map((l) => <li key={l}>{l}</li>)}</ul>
          )}
          {!busy && summary.secrets_to_store > 0 && (
            <p className="hint">{plural(summary.secrets_to_store, "senha será gravada", "senhas serão gravadas")} no cofre{preview.needs_vault ? " (o cofre será desbloqueado antes)" : ""}.</p>
          )}
          {!busy && warnings.length > 0 && (
            <details className="import-warnings" open>
              <summary>{plural(warnings.length, "aviso", "avisos")} para revisar</summary>
              <ul>{warnings.map((w) => <li key={w}>{w}</li>)}</ul>
            </details>
          )}
          {!busy && report.passwords_failed > 0 && (
            <p className="error">{plural(report.passwords_failed, "senha não pôde ser descriptografada", "senhas não puderam ser descriptografadas")} e ficará sem senha.</p>
          )}
        </div>

        <div className="actions">
          <button type="button" className="link" onClick={() => help.openManual({ chapterId: source === "sshconfig" ? "importar-ssh-config" : source === "native" ? "exportar" : "importar" })}>Como funciona?</button>
          <span className="spacer" />
          <button type="button" onClick={onCancel}>Cancelar</button>
          <button type="button" className="primary" disabled={busy || noop} onClick={onConfirm}>Importar</button>
        </div>
      </div>
    </div>
  );
}
