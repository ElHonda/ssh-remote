import { useEffect, useMemo, useRef, useState } from "react";
import type { Snippet } from "../types";
import { Icon } from "./Icon";
import { filterSnippets, MAX_COMMAND, MAX_NAME, newSnippet, previewLine, validateSnippet } from "../lib/snippets";

interface Props {
  snippets: Snippet[];
  /** Há uma sessão ativa para receber o snippet? Sem ela a lista abre, mas enviar avisa. */
  canSend: boolean;
  onSend: (s: Snippet) => void;
  /** Grava a lista inteira (o App valida de novo e persiste). */
  onSave: (next: Snippet[]) => void;
  onClose: () => void;
}

/**
 * Paleta de snippets: digite para filtrar, ↑/↓ para escolher, Enter envia à sessão ativa.
 * Novo, editar e excluir ficam na própria janela.
 */
export function SnippetPalette({ snippets, canSend, onSend, onSave, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const [editing, setEditing] = useState<Snippet | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useMemo(() => filterSnippets(snippets, query), [snippets, query]);
  const current = list[Math.min(cursor, list.length - 1)];

  useEffect(() => { if (!editing) input.current?.focus(); }, [editing]);

  const startEdit = (s: Snippet, fresh = false) => { setEditing({ ...s }); setIsNew(fresh); setError(null); };

  const submitEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const err = validateSnippet(editing);
    if (err) { setError(err); return; }
    const clean = { ...editing, name: editing.name.trim() };
    onSave(isNew ? [...snippets, clean] : snippets.map((s) => (s.id === clean.id ? clean : s)));
    setEditing(null);
  };

  if (editing) {
    return (
      <div className="modal-backdrop">
        <form className="modal wide" role="dialog" aria-label={isNew ? "Novo snippet" : "Editar snippet"} onSubmit={submitEdit}
          onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setEditing(null); } }}>
          <h3>{isNew ? "Novo snippet" : "Editar snippet"}</h3>
          <label>Nome
            <input autoFocus value={editing.name} maxLength={MAX_NAME} placeholder="Reiniciar o nginx" onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
          </label>
          <label>Comando
            <textarea
              className="snippet-command" rows={5} spellCheck={false} maxLength={MAX_COMMAND} value={editing.command}
              placeholder={"sudo systemctl restart nginx"} onChange={(e) => setEditing({ ...editing, command: e.target.value })}
            />
          </label>
          <label className="check">
            <input type="checkbox" checked={editing.run} onChange={(e) => setEditing({ ...editing, run: e.target.checked })} />
            Executar ao enviar (aperta Enter depois do texto)
          </label>
          <p className="hint">
            {editing.run
              ? "O comando roda assim que for enviado. Com várias linhas, todas rodam em sequência."
              : "O texto só aparece no prompt, para você revisar e apertar Enter."}
          </p>
          {error && <p className="error">{error}</p>}
          <div className="actions">
            <button type="button" onClick={() => setEditing(null)}>Cancelar</button>
            <button type="submit" className="primary">Salvar</button>
          </div>
        </form>
      </div>
    );
  }

  const choose = (s: Snippet | undefined) => { if (s) onSend(s); };

  return (
    <div className="modal-backdrop palette-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal palette" role="dialog" aria-label="Snippets">
        <div className="palette-head">
          <Icon name="bolt" size={15} />
          <input
            ref={input} value={query} placeholder="Buscar snippet…" aria-label="Buscar snippet" spellCheck={false}
            onChange={(e) => { setQuery(e.target.value); setCursor(0); }}
            onKeyDown={(e) => {
              if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); }
              else if (e.key === "ArrowDown") { e.preventDefault(); setCursor((c) => Math.min(c + 1, list.length - 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setCursor((c) => Math.max(c - 1, 0)); }
              else if (e.key === "Enter") { e.preventDefault(); choose(current); }
            }}
          />
          <button type="button" className="ghost" title="Novo snippet" aria-label="Novo snippet" onClick={() => startEdit(newSnippet(), true)}>
            <Icon name="plus" size={14} />
          </button>
        </div>

        {snippets.length === 0 ? (
          <div className="palette-empty">
            <p>Nenhum snippet ainda.</p>
            <p className="hint">Snippets são comandos salvos que você envia à sessão ativa com dois toques.</p>
            <button type="button" className="primary" onClick={() => startEdit(newSnippet(), true)}>Criar o primeiro</button>
          </div>
        ) : list.length === 0 ? (
          <p className="palette-empty hint">Nenhum snippet combina com “{query}”.</p>
        ) : (
          <ul className="palette-list" role="listbox" aria-label="Snippets">
            {list.map((s, i) => (
              <li key={s.id} role="option" aria-selected={s === current} className={s === current ? "sel" : ""} onMouseEnter={() => setCursor(i)}>
                <button type="button" className="pick" onClick={() => choose(s)}>
                  <span className="pname">{s.name}{!s.run && <em title="Só aparece no prompt, sem executar"> · sem Enter</em>}</span>
                  <code className="pcmd">{previewLine(s.command)}</code>
                </button>
                <span className="pactions">
                  <button type="button" title="Editar" aria-label={`Editar ${s.name}`} onClick={() => startEdit(s)}><Icon name="edit" size={13} /></button>
                  <button type="button" className="danger" title="Excluir" aria-label={`Excluir ${s.name}`}
                    onClick={() => { onSave(snippets.filter((x) => x.id !== s.id)); }}><Icon name="trash" size={13} /></button>
                </span>
              </li>
            ))}
          </ul>
        )}

        <div className="palette-foot">
          <span>{canSend ? "Enter envia à sessão ativa" : "Abra uma sessão para enviar"}</span>
          <span>↑↓ escolhe · Esc fecha</span>
        </div>
      </div>
    </div>
  );
}
