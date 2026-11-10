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
  onSubmit: (value: string) => void;
  onCancel: () => void;
}

export function PasswordModal({ title, hint, optional, confirm, error, submitLabel = "OK", cancelLabel = "Cancelar", onSubmit, onCancel }: Props) {
  const [value, setValue] = useState("");
  const [again, setAgain] = useState("");
  const mismatch = confirm && again !== "" && again !== value;
  const valid = (optional || value !== "") && (!confirm || value === again);
  return (
    <div className="modal-backdrop">
      <form className="modal" onSubmit={(e) => { e.preventDefault(); if (valid) onSubmit(value); }}>
        <h3>{title}</h3>
        {hint && <p className="hint">{hint}</p>}
        <input type="password" autoFocus value={value} onChange={(e) => setValue(e.target.value)} placeholder="Senha" />
        {confirm && <input type="password" value={again} onChange={(e) => setAgain(e.target.value)} placeholder="Repita a senha" />}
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
