import type { AssistView } from "../lib/terminal-assist";

const WINDOW = 6;

/**
 * Lista dos comandos do histórico com o mesmo começo. Dois usos:
 *  - **↑**: escolhe entre os comandos da conexão; Enter executa, → só completa e Esc cancela;
 *  - **Ctrl+Espaço** (autocompletar): comandos de todas as conexões, agrupados; Enter/Tab/→ completam sem
 *    executar, Ctrl+Espaço alterna entre «mais recentes» e «mais usados» e a lista se refina ao digitar.
 */
export function AssistList({ view }: { view: AssistView }) {
  const start = Math.max(0, Math.min(view.index - Math.floor(WINDOW / 2), view.matches.length - WINDOW));
  const shown = view.matches.slice(start, start + WINDOW);
  const complete = view.kind === "complete";
  return (
    <div
      className={"assist-list" + (complete ? " complete" : "")} role="listbox" aria-label={complete ? "Autocompletar comandos" : "Comandos do histórico"}
      style={view.anchor ? (view.anchor.above ? { top: view.anchor.y - 22, bottom: "auto", transform: "translateY(-100%)" } : { top: view.anchor.y, bottom: "auto" }) : undefined}
    >
      {complete && (
        <div className="assist-sort" data-sort={view.sort}>
          <b>{view.sort === "frequent" ? "Mais usados" : "Mais recentes"}</b>
          <span>Ctrl+Espaço alterna para «{view.sort === "frequent" ? "mais recentes" : "mais usados"}»</span>
        </div>
      )}
      {shown.map((m, i) => (
        <div key={start + i} role="option" aria-selected={start + i === view.index} className={start + i === view.index ? "sel" : ""}>
          <code>{m}</code>
          {complete && view.details?.[start + i] && <small>{view.details[start + i]}</small>}
        </div>
      ))}
      <div className="assist-hint">
        {complete
          ? `${view.index + 1} de ${view.matches.length} · ↑↓ escolhe · Enter/Tab completa · Esc fecha`
          : `${view.index + 1} de ${view.matches.length} · ↑↓ escolhe · Enter executa · → completa · Esc cancela`}
      </div>
    </div>
  );
}
