import type { AssistView } from "../lib/terminal-assist";

const WINDOW = 6;

/**
 * Lista do **autocompletar** (Ctrl+Espaço): comandos lembrados de todas as conexões, agrupados pelo texto.
 * Enter, Tab e → completam sem executar; ↑ ↓ escolhem; Ctrl+Espaço de novo alterna entre «mais recentes» e
 * «mais usados»; a lista se refina ao digitar e Esc fecha.
 */
export function AssistList({ view }: { view: AssistView }) {
  const start = Math.max(0, Math.min(view.index - Math.floor(WINDOW / 2), view.matches.length - WINDOW));
  const shown = view.matches.slice(start, start + WINDOW);
  return (
    <div
      className="assist-list complete" role="listbox" aria-label="Autocompletar comandos"
      style={view.anchor ? (view.anchor.above ? { top: view.anchor.y - 22, bottom: "auto", transform: "translateY(-100%)" } : { top: view.anchor.y, bottom: "auto" }) : undefined}
    >
      <div className="assist-sort" data-sort={view.sort}>
        <b>{view.sort === "frequent" ? "Mais usados" : "Mais recentes"}</b>
        <span>Ctrl+Espaço alterna para «{view.sort === "frequent" ? "mais recentes" : "mais usados"}»</span>
      </div>
      {shown.map((m, i) => (
        <div key={start + i} role="option" aria-selected={start + i === view.index} className={start + i === view.index ? "sel" : ""}>
          <code>{m}</code>
          {view.details?.[start + i] && <small>{view.details[start + i]}</small>}
        </div>
      ))}
      <div className="assist-hint">{view.index + 1} de {view.matches.length} · ↑↓ escolhe · Enter/Tab completa · Del esquece · Esc fecha</div>
    </div>
  );
}
