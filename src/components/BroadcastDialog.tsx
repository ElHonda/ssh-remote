import { useEffect, useState } from "react";
import { Icon } from "./Icon";

export interface BroadcastPanel {
  id: string;
  title: string;
  /** Cor de destaque da conexão (ajuda a não misturar produção com homologação). */
  color?: string;
  connected: boolean;
}

interface Props {
  panels: BroadcastPanel[];
  /** Painéis que já estão transmitindo (vazio = parada). */
  active: readonly string[];
  onStart: (ids: string[]) => void;
  onStop: () => void;
  onClose: () => void;
}

/**
 * Escolhe as sessões que recebem a digitação uma da outra. Só sessões **conectadas** entram, e é
 * preciso ao menos duas. O aviso fica à vista: o que se digita vai a todas, inclusive senhas.
 */
export function BroadcastDialog({ panels, active, onStart, onStop, onClose }: Props) {
  const connected = panels.filter((p) => p.connected).map((p) => p.id);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(active.length ? active : connected));
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);

  const ids = connected.filter((id) => picked.has(id));
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form
        className="modal confirm warning" role="dialog" aria-labelledby="bc-title"
        onSubmit={(e) => { e.preventDefault(); if (ids.length >= 2) onStart(ids); }}
      >
        <div className="confirm-head">
          <span className="confirm-icon" aria-hidden="true"><Icon name="broadcast" size={20} /></span>
          <div className="confirm-text">
            <h3 id="bc-title">Transmitir digitação</h3>
            <p className="confirm-msg">
              O que você digitar (ou colar) em uma das sessões marcadas vai para <b>todas elas</b>, inclusive senhas e comandos
              destrutivos. Confira os servidores antes de começar.
            </p>
          </div>
        </div>

        {panels.length === 0 ? (
          <p className="hint">Nenhuma sessão aberta. Abra pelo menos duas conexões.</p>
        ) : (
          <ul className="bc-list" aria-label="Sessões">
            {panels.map((p) => (
              <li key={p.id}>
                <label className={"check" + (p.connected ? "" : " off")}>
                  <input type="checkbox" disabled={!p.connected} checked={p.connected && picked.has(p.id)} onChange={() => toggle(p.id)} />
                  {p.color && <span className="tab-dot" aria-hidden="true" style={{ ["--tab-color" as string]: p.color }} />}
                  <span className="bc-name">{p.title}</span>
                  {!p.connected && <span className="bc-off">não conectada</span>}
                </label>
              </li>
            ))}
          </ul>
        )}
        {connected.length >= 2 && (
          <div className="bc-quick">
            <button type="button" className="link" onClick={() => setPicked(new Set(connected))}>Marcar todas</button>
            <button type="button" className="link" onClick={() => setPicked(new Set())}>Limpar</button>
          </div>
        )}

        <div className="actions">
          {active.length > 0 && <button type="button" onClick={onStop}>Parar transmissão</button>}
          <span className="spacer" />
          <button type="button" onClick={onClose}>Cancelar</button>
          <button type="submit" className="primary warn-solid" disabled={ids.length < 2}>
            {active.length > 0 ? "Atualizar" : "Iniciar transmissão"} ({ids.length})
          </button>
        </div>
      </form>
    </div>
  );
}
