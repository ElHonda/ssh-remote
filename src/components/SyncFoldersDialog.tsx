import { useEffect } from "react";
import { formatSize } from "../lib/sftp";
import { summarizePlan, type SyncPlan } from "../lib/folder-sync";

interface Props {
  fromLabel: string;
  toLabel: string;
  fromDir: string;
  toDir: string;
  /** null = ainda comparando. */
  plan: SyncPlan | null;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}

const SHOWN = 200;

/** Prévia da sincronização de pastas: o que seria copiado, antes de copiar. Nunca apaga nada no destino. */
export function SyncFoldersDialog({ fromLabel, toLabel, fromDir, toDir, plan, error, onConfirm, onCancel }: Props) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onCancel(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onCancel]);
  const n = plan?.items.length ?? 0;
  return (
    <div className="modal-backdrop">
      <div className="modal wide" role="dialog" aria-label="Sincronizar pastas">
        <h3>Sincronizar pastas</h3>
        <p className="hint">
          Copia de <b>{fromLabel}</b> <code>{fromDir}</code> para <b>{toLabel}</b> <code>{toDir}</code> o que <b>falta</b> ou está <b>desatualizado</b>.
          <b> Nada é apagado</b> no destino.
        </p>
        {error && <p className="error" role="alert">{error}</p>}
        {!plan && !error && <p role="status">Comparando as pastas…</p>}
        {plan && (
          <>
            <p role="status" className="sync-summary">
              <b>{summarizePlan(plan)}</b>
              {n > 0 && <> · {formatSize(plan.bytes)}</>}
              {plan.mkdirs.length > 0 && <> · {plan.mkdirs.length} {plan.mkdirs.length === 1 ? "pasta nova" : "pastas novas"}</>}
              <> · {plan.scanned} {plan.scanned === 1 ? "arquivo comparado" : "arquivos comparados"}</>
            </p>
            {plan.truncated && <p className="error" role="alert">A pasta tem arquivos demais: só os primeiros foram comparados. Sincronize subpastas separadamente.</p>}
            {n > 0 && (
              <ul className="sync-list" aria-label="O que será copiado">
                {plan.items.slice(0, SHOWN).map((i) => (
                  <li key={`${i.rel}/${i.name}`}><span>{i.rel ? `${i.rel}/` : ""}{i.name}</span><small>{i.reason} · {formatSize(i.size)}</small></li>
                ))}
                {n > SHOWN && <li><small>… e mais {n - SHOWN}</small></li>}
              </ul>
            )}
            {plan.skipped.length > 0 && (
              <details><summary>{plan.skipped.length} ignorado(s)</summary><ul>{plan.skipped.slice(0, 50).map((s) => <li key={s}>{s}</li>)}</ul></details>
            )}
          </>
        )}
        <div className="actions">
          <button type="button" onClick={onCancel}>Cancelar</button>
          <button type="button" className="primary" disabled={!plan || n === 0} onClick={onConfirm}>{n > 0 ? `Copiar ${n} ${n === 1 ? "arquivo" : "arquivos"}` : "Nada a copiar"}</button>
        </div>
      </div>
    </div>
  );
}
