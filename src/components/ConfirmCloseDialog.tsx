import { useEffect, useState } from "react";

interface Props {
  title: string;
  /** Resolve com `dontAskAgain` marcado apenas quando o usuário confirma. */
  onConfirm: (dontAskAgain: boolean) => void;
  onCancel: () => void;
}

/** "Fechar esta sessão?" com a opção de não perguntar de novo (como as abas de um navegador). */
export function ConfirmCloseDialog({ title, onConfirm, onCancel }: Props) {
  const [never, setNever] = useState(false);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onCancel(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onCancel]);
  return (
    <div className="modal-backdrop">
      <form className="modal" onSubmit={(e) => { e.preventDefault(); onConfirm(never); }}>
        <h3>Fechar a sessão?</h3>
        <p className="hint">A conexão com <b>{title}</b> está ativa. Fechar a aba encerra a sessão e o que estiver rodando nela.</p>
        <label className="check">
          <input type="checkbox" checked={never} onChange={(e) => setNever(e.target.checked)} />
          Não perguntar novamente
        </label>
        <div className="actions">
          <button type="button" onClick={onCancel}>Cancelar</button>
          <button type="submit" className="primary danger-solid" autoFocus>Fechar sessão</button>
        </div>
      </form>
    </div>
  );
}
