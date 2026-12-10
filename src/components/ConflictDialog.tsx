import { useEffect } from "react";

interface Props {
  /** O item que já existe no destino. */
  name: string;
  /** Onde ele está (para o usuário saber de qual lado). */
  where: string;
  /** Mover (em vez de copiar): muda o texto, porque substituir apaga o item do destino. */
  moving?: boolean;
  onChoose: (choice: "overwrite" | "skip" | null) => void;
}

/** Destino já tem o item: substituir, pular o que já existe ou cancelar. */
export function ConflictDialog({ name, where, moving = false, onChoose }: Props) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onChoose(null); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onChoose]);
  return (
    <div className="modal-backdrop">
      <div className="modal" role="dialog" aria-label="Já existe">
        <h3>Já existe no destino</h3>
        <p className="hint">
          {moving
            ? <><b>{name}</b> já existe em <b>{where}</b>. Substituir <b>apaga o que está lá</b> e põe o item movido no lugar; cancelar deixa tudo como está.</>
            : <><b>{name}</b> (ou algo dentro dele) já existe em <b>{where}</b>. Substituir apaga o conteúdo atual dos arquivos repetidos; pular mantém o que já está lá e copia só o que falta.</>}
        </p>
        <div className="actions">
          <button type="button" onClick={() => onChoose(null)}>Cancelar</button>
          {!moving && <button type="button" onClick={() => onChoose("skip")}>Pular os que já existem</button>}
          <button type="button" className="primary" autoFocus onClick={() => onChoose("overwrite")}>Substituir</button>
        </div>
      </div>
    </div>
  );
}
