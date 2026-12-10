import type { RemoteEdit } from "../lib/use-remote-edits";

interface Props {
  edits: RemoteEdit[];
  onSave: (id: string) => void;
  onDiscard: (id: string) => void;
}

/** Faixa «Editando»: cada arquivo aberto no editor, com enviar de volta (só quando você pede) e descartar a cópia. */
export function EditBar({ edits, onSave, onDiscard }: Props) {
  if (edits.length === 0) return null;
  return (
    <div className="edit-bar" role="region" aria-label="Arquivos em edição">
      {edits.map((e) => (
        <div key={e.id} className={"edit-row" + (e.changed ? " changed" : "")} data-edit={e.name}>
          <span className="edit-name" title="Cópia temporária neste computador; o servidor só muda quando você enviar.">
            Editando <b>{e.name}</b>{e.changed ? " — alterado" : ""}
          </span>
          {e.note && <span className="hint" role="status">{e.note}</span>}
          <button type="button" className={e.changed ? "primary" : ""} disabled={e.busy || !e.changed} onClick={() => onSave(e.id)}>Enviar alterações</button>
          <button type="button" disabled={e.busy} onClick={() => onDiscard(e.id)} title="Apaga a cópia temporária; não mexe no servidor">{e.changed ? "Descartar" : "Fechar"}</button>
        </div>
      ))}
    </div>
  );
}
