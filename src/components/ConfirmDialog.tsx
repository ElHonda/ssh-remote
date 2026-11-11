import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon, type IconName } from "./Icon";

export type ConfirmTone = "danger" | "warning" | "default";

export interface ConfirmOptions {
  title: string;
  /** Texto principal; pode destacar nomes com <b>. */
  message: ReactNode;
  /** Bloco em fonte monoespaçada (ex.: o fingerprint de um host), com botão de copiar. */
  detail?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** danger = ação destrutiva (botão vermelho); warning = pede atenção (âmbar). */
  tone?: ConfirmTone;
  /** Caixa opcional, como "Não perguntar novamente". O resultado vem em `checked`. */
  checkbox?: string;
}

export interface ConfirmResult {
  ok: boolean;
  checked: boolean;
}

const ICON: Record<ConfirmTone, IconName> = { danger: "trash", warning: "shield", default: "info" };

interface Props extends ConfirmOptions {
  onResult: (r: ConfirmResult) => void;
}

/**
 * Confirmação do app (no lugar do diálogo nativo do SO). Em ações destrutivas ou de segurança o foco
 * começa em **Cancelar**, para que um Enter distraído nunca apague nem confie num servidor.
 */
export function ConfirmDialog({ title, message, detail, confirmLabel = "Confirmar", cancelLabel = "Cancelar", tone = "default", checkbox, onResult }: Props) {
  const [checked, setChecked] = useState(false);
  const [copied, setCopied] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const safeFocus = tone !== "default";

  useEffect(() => {
    (safeFocus ? cancelRef : confirmRef).current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); onResult({ ok: false, checked }); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [safeFocus, checked, onResult]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(detail ?? "");
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* sem permissão de área de transferência: o texto continua selecionável */ }
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onResult({ ok: false, checked }); }}>
      <form
        className={"modal confirm " + tone} role="alertdialog" aria-labelledby="confirm-title"
        onSubmit={(e) => { e.preventDefault(); onResult({ ok: true, checked }); }}
      >
        <div className="confirm-head">
          <span className="confirm-icon" aria-hidden="true"><Icon name={ICON[tone]} size={20} /></span>
          <div className="confirm-text">
            <h3 id="confirm-title">{title}</h3>
            <p className="confirm-msg">{message}</p>
          </div>
        </div>
        {detail && (
          <div className="confirm-detail">
            <code>{detail}</code>
            <button type="button" className="ghost" onClick={() => void copy()} title="Copiar">
              <Icon name="copy" size={13} /> {copied ? "Copiado" : "Copiar"}
            </button>
          </div>
        )}
        {checkbox && (
          <label className="check">
            <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
            {checkbox}
          </label>
        )}
        <div className="actions">
          <button type="button" ref={cancelRef} onClick={() => onResult({ ok: false, checked })}>{cancelLabel}</button>
          <button type="submit" ref={confirmRef} className={"primary " + (tone === "danger" ? "danger-solid" : tone === "warning" ? "warn-solid" : "")}>
            {confirmLabel}
          </button>
        </div>
      </form>
    </div>
  );
}
