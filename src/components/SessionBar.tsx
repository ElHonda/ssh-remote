import { useEffect, useState } from "react";
import type { SessionState } from "../lib/session";
import { MAX_AUTO_ATTEMPTS } from "../lib/session";
import { Icon } from "./Icon";

interface Props {
  state: SessionState;
  onReconnect: () => void;
  onCancelRetry: () => void;
  onClosePanel: () => void;
}

/** Faixa sobre o terminal quando a sessão não está conectada: motivo e ações. */
export function SessionBar({ state, onReconnect, onCancelRetry, onClosePanel }: Props) {
  const retryAt = state.phase === "dropped" ? state.retryAt : undefined;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (retryAt === undefined) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [retryAt]);

  if (state.phase === "connected") return null;

  let tone = "info";
  let text = "";
  let actions: React.ReactNode = null;

  switch (state.phase) {
    case "connecting":
      text = state.attempt > 0 ? `Reconectando (tentativa ${state.attempt}/${MAX_AUTO_ATTEMPTS})…` : "Conectando…";
      break;
    case "ended":
      tone = "warn";
      text = `Sessão encerrada (código ${state.code}).`;
      actions = <button onClick={onReconnect}><Icon name="restore" size={13} />Reconectar</button>;
      break;
    case "dropped": {
      tone = "error";
      if (retryAt !== undefined) {
        const secs = Math.max(0, Math.ceil((retryAt - now) / 1000));
        text = `Conexão perdida. Nova tentativa em ${secs}s (${state.attempt}/${MAX_AUTO_ATTEMPTS}).`;
        actions = (
          <>
            <button onClick={onReconnect}><Icon name="restore" size={13} />Agora</button>
            <button onClick={onCancelRetry}>Cancelar</button>
          </>
        );
      } else {
        text = `Sem conexão: ${state.message}`;
        actions = <button onClick={onReconnect}><Icon name="restore" size={13} />Reconectar</button>;
      }
      break;
    }
    case "failed":
      tone = "error";
      text = state.message;
      actions = state.retriable ? <button onClick={onReconnect}><Icon name="restore" size={13} />Tentar de novo</button> : null;
      break;
  }

  return (
    <div className={"session-bar " + tone} role="status">
      <span className="msg">{text}</span>
      <span className="acts">
        {actions}
        {state.phase !== "connecting" && <button className="ghost" title="Fechar esta aba" onClick={onClosePanel}><Icon name="x" size={13} /></button>}
      </span>
    </div>
  );
}
