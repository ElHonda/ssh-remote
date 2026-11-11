import { useEffect, useState } from "react";

interface Props {
  current: string;
  /** Nome da conexão, mostrado como dica de "deixe em branco para voltar a ele". */
  connectionName: string;
  onSubmit: (value: string) => void;
  onCancel: () => void;
}

export function RenameTabDialog({ current, connectionName, onSubmit, onCancel }: Props) {
  const [value, setValue] = useState(current);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onCancel(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onCancel]);
  return (
    <div className="modal-backdrop">
      <form className="modal" onSubmit={(e) => { e.preventDefault(); onSubmit(value); }}>
        <h3>Renomear aba</h3>
        <p className="hint">Deixe em branco para voltar ao nome da conexão (<b>{connectionName}</b>).</p>
        <input
          autoFocus aria-label="Nome da aba" value={value} maxLength={80}
          onChange={(e) => setValue(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
        />
        <div className="actions">
          <button type="button" onClick={onCancel}>Cancelar</button>
          <button type="submit" className="primary">Renomear</button>
        </div>
      </form>
    </div>
  );
}
