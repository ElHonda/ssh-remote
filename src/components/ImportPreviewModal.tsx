import type { ImportPreview, MergeMode } from "../types";
import { isNoop, plural, summaryLines } from "../lib/format";
import { useHelp } from "../lib/help-context";

interface Props {
  preview: ImportPreview;
  mode: MergeMode;
  busy: boolean;
  onMode: (m: MergeMode) => void;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ImportPreviewModal({ preview, mode, busy, onMode, onConfirm, onCancel }: Props) {
  const { report, summary } = preview;
  const help = useHelp();
  const lines = summaryLines(summary);
  const noop = isNoop(summary);
  return (
    <div className="modal-backdrop">
      <div className="modal wide" role="dialog" aria-label="Importar do mRemoteNG">
        <h3>Importar do mRemoteNG</h3>
        <p className="hint">
          O arquivo tem {plural(report.imported, "conexão SSH", "conexões SSH")}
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
          {!busy && report.passwords_failed > 0 && (
            <p className="error">{plural(report.passwords_failed, "senha não pôde ser descriptografada", "senhas não puderam ser descriptografadas")} e ficará sem senha.</p>
          )}
        </div>

        <div className="actions">
          <button type="button" className="link" onClick={() => help.openManual({ chapterId: "importar" })}>Como funciona?</button>
          <span className="spacer" />
          <button type="button" onClick={onCancel}>Cancelar</button>
          <button type="button" className="primary" disabled={busy || noop} onClick={onConfirm}>Importar</button>
        </div>
      </div>
    </div>
  );
}
