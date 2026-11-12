import { useEffect, useRef } from "react";
import { Icon } from "./Icon";

export interface SearchState {
  term: string;
  caseSensitive: boolean;
  regex: boolean;
}

interface Props {
  state: SearchState;
  /** Posição do resultado atual e total; -1/0 = nada encontrado. */
  results: { index: number; count: number };
  onChange: (next: SearchState) => void;
  onFind: (direction: "next" | "prev") => void;
  onClose: () => void;
}

/** Barra de busca no canto do terminal: Enter = próximo, Shift+Enter = anterior, Esc = fecha. */
export function SearchBar({ state, results, onChange, onFind, onClose }: Props) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); input.current?.select(); }, []);

  const status = !state.term ? "" : results.count > 0 ? `${results.index + 1} de ${results.count}` : "Sem resultados";

  return (
    <div className="search-bar" role="search" aria-label="Buscar no terminal">
      <input
        ref={input} value={state.term} placeholder="Buscar no terminal" aria-label="Buscar no terminal" spellCheck={false}
        className={state.term && results.count === 0 ? "none" : ""}
        onChange={(e) => onChange({ ...state, term: e.target.value })}
        onKeyDown={(e) => {
          if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); }
          else if (e.key === "Enter") { e.preventDefault(); onFind(e.shiftKey ? "prev" : "next"); }
        }}
      />
      <span className="search-count" aria-live="polite">{status}</span>
      <button
        type="button" title="Diferenciar maiúsculas de minúsculas" aria-label="Diferenciar maiúsculas" aria-pressed={state.caseSensitive}
        className={"toggle" + (state.caseSensitive ? " on" : "")} onClick={() => onChange({ ...state, caseSensitive: !state.caseSensitive })}
      >Aa</button>
      <button
        type="button" title="Expressão regular" aria-label="Expressão regular" aria-pressed={state.regex}
        className={"toggle" + (state.regex ? " on" : "")} onClick={() => onChange({ ...state, regex: !state.regex })}
      >.*</button>
      <button type="button" title="Resultado anterior (Shift+Enter)" aria-label="Resultado anterior" onClick={() => onFind("prev")}>
        <span className="rot-up"><Icon name="chevron" size={13} /></span>
      </button>
      <button type="button" title="Próximo resultado (Enter)" aria-label="Próximo resultado" onClick={() => onFind("next")}>
        <span className="rot-down"><Icon name="chevron" size={13} /></span>
      </button>
      <button type="button" title="Fechar (Esc)" aria-label="Fechar busca" onClick={onClose}><Icon name="x" size={13} /></button>
    </div>
  );
}
