import type { AssistView } from "../lib/terminal-assist";

const WINDOW = 6;

/**
 * Lista dos comandos do histórico com o mesmo começo, enquanto se escolhe com ↑ e ↓. Fica no canto do
 * terminal; Enter executa o escolhido, → só completa a linha e Esc cancela.
 */
export function AssistList({ view }: { view: AssistView }) {
  const start = Math.max(0, Math.min(view.index - Math.floor(WINDOW / 2), view.matches.length - WINDOW));
  const shown = view.matches.slice(start, start + WINDOW);
  return (
    <div
      className="assist-list" role="listbox" aria-label="Comandos do histórico"
      style={view.anchor ? (view.anchor.above ? { top: view.anchor.y - 22, bottom: "auto", transform: "translateY(-100%)" } : { top: view.anchor.y, bottom: "auto" }) : undefined}
    >
      {shown.map((m, i) => (
        <div key={start + i} role="option" aria-selected={start + i === view.index} className={start + i === view.index ? "sel" : ""}>
          <code>{m}</code>
        </div>
      ))}
      <div className="assist-hint">
        {view.index + 1} de {view.matches.length} · ↑↓ escolhe · Enter executa · → completa · Esc cancela
      </div>
    </div>
  );
}
