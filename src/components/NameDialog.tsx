import { useEffect, useState } from "react";

interface Props {
  title: string;
  label: string;
  initial?: string;
  confirmLabel: string;
  /** Devolve o motivo de o nome não servir (null = serve). */
  validate?: (value: string) => string | null;
  onSubmit: (value: string) => void;
  onCancel: () => void;
}

/** Pede um nome (nova pasta, renomear). */
export function NameDialog({ title, label, initial = "", confirmLabel, validate, onSubmit, onCancel }: Props) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onCancel(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onCancel]);
  return (
    <div className="modal-backdrop">
      <form
        className="modal" role="dialog" aria-label={title}
        onSubmit={(e) => {
          e.preventDefault();
          const problem = validate?.(value) ?? null;
          if (problem) return setError(problem);
          onSubmit(value.trim());
        }}
      >
        <h3>{title}</h3>
        <label>{label}
          <input
            autoFocus aria-label={label} value={value} maxLength={255}
            onChange={(e) => { setValue(e.target.value); setError(null); }}
            onFocus={(e) => e.currentTarget.select()}
          />
        </label>
        {error && <p className="error">{error}</p>}
        <div className="actions">
          <button type="button" onClick={onCancel}>Cancelar</button>
          <button type="submit" className="primary">{confirmLabel}</button>
        </div>
      </form>
    </div>
  );
}
