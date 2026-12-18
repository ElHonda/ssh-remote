import { describeForward } from "../lib/inherit";
import type { ForwardStatus } from "../types";

/** Estado de um túnel em texto: escutando, fechado ou com erro. */
export function tunnelState(f: ForwardStatus): "ok" | "closed" | "error" {
  return f.error ? "error" : f.closed ? "closed" : "ok";
}

interface Props {
  forwards: ForwardStatus[];
  onClose: (index: number) => void;
  onReopen: (index: number) => void;
  onDismiss: () => void;
}

/** Lista dos túneis da sessão, com o estado de cada um e a ação de fechar ou reabrir. */
export function TunnelsPanel({ forwards, onClose, onReopen, onDismiss }: Props) {
  return (
    <div className="tunnels-panel" role="dialog" aria-label="Túneis da sessão" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onDismiss(); } }}>
      <div className="tunnels-head">
        <strong>Túneis desta sessão</strong>
        <button type="button" className="tunnels-x" aria-label="Fechar a lista de túneis" onClick={onDismiss}>×</button>
      </div>
      <ul>
        {forwards.map((f, i) => {
          const st = tunnelState(f);
          return (
            <li key={i} data-state={st}>
              <span className="tunnel-dot" aria-hidden="true" />
              <span className="tunnel-desc">
                {describeForward(f.forward)}
                <small>{st === "ok" ? "Escutando" : st === "closed" ? "Fechado" : f.error}</small>
              </span>
              {st === "ok"
                ? <button type="button" aria-label={`Fechar o túnel ${describeForward(f.forward)}`} onClick={() => onClose(i)}>Fechar</button>
                : <button type="button" aria-label={`Reabrir o túnel ${describeForward(f.forward)}`} onClick={() => onReopen(i)}>Reabrir</button>}
            </li>
          );
        })}
      </ul>
      <p className="hint">Fechar derruba também as conexões em andamento. Os túneis fecham junto com a sessão.</p>
    </div>
  );
}
