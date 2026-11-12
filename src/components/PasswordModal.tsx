import { useState } from "react";

interface Props {
  title: string;
  hint?: string;
  optional?: boolean;
  /** Pede a senha duas vezes (criação do cofre). */
  confirm?: boolean;
  error?: string | null;
  submitLabel?: string;
  cancelLabel?: string;
  /** `remember` = a caixa opcional (ex.: "Lembrar neste computador") estava marcada. */
  onSubmit: (value: string, remember: boolean) => void;
  onCancel: () => void;
  /** Mostra uma caixa de seleção abaixo do campo (desmarcada por padrão). */
  remember?: { label: string };
}

export function PasswordModal({ title, hint, optional, confirm, error, submitLabel = "OK", cancelLabel = "Cancelar", onSubmit, onCancel, remember }: Props) {
  const [value, setValue] = useState("");
  const [rememberOn, setRememberOn] = useState(false);
  const [again, setAgain] = useState("");
  const mismatch = confirm && again !== "" && again !== value;
  const valid = (optional || value !== "") && (!confirm || value === again);
  return (
    <div className="modal-backdrop">
      <form className="modal" onSubmit={(e) => { e.preventDefault(); if (valid) onSubmit(value, rememberOn); }}>
        <h3>{title}</h3>
        {hint && <p className="hint">{hint}</p>}
        <input type="password" autoFocus value={value} onChange={(e) => setValue(e.target.value)} placeholder="Senha" />
        {confirm && <input type="password" value={again} onChange={(e) => setAgain(e.target.value)} placeholder="Repita a senha" />}
        {remember && (
          <label className="check">
            <input type="checkbox" checked={rememberOn} onChange={(e) => setRememberOn(e.target.checked)} />
            {remember.label}
          </label>
        )}
        {error && <p className="error">{error}</p>}
        {mismatch && <p className="error">As senhas não coincidem</p>}
        <div className="actions">
          <button type="button" onClick={onCancel}>{cancelLabel}</button>
          <button type="submit" className="primary" disabled={!valid}>{submitLabel}</button>
        </div>
      </form>
    </div>
  );
}
