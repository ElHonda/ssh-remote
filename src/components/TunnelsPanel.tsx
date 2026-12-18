import { useState } from "react";
import { describeForward, listenHost, remoteBindExposesNetwork, remoteNeedsConfirm, remoteReachesNetwork } from "../lib/inherit";
import { useConfirm } from "../lib/confirm-context";
import { EMPTY_TUNNEL_FORM, formToForward, isSaved, takenPorts, tunnelFormProblem, type TunnelForm } from "../lib/tunnel-form";
import type { Forward, ForwardStatus } from "../types";

/** Estado de um túnel em texto: escutando, fechado ou com erro. */
export function tunnelState(f: ForwardStatus): "ok" | "closed" | "error" {
  return f.error ? "error" : f.closed ? "closed" : "ok";
}

interface Props {
  forwards: ForwardStatus[];
  /** Túneis salvos na conexão (para saber quais avulsos já foram salvos). */
  saved: Forward[] | undefined;
  onClose: (index: number) => void;
  onReopen: (index: number) => void;
  /** Abre um túnel avulso (só para esta sessão). */
  onOpen: (forward: Forward) => void;
  /** Grava um túnel avulso na conexão; devolve o motivo se não der. */
  onSave: (forward: Forward) => string | null;
  onDismiss: () => void;
}

/** Lista dos túneis da sessão (estado, fechar/reabrir, salvar os avulsos) e o formulário de túnel avulso. */
export function TunnelsPanel({ forwards, saved, onClose, onReopen, onOpen, onSave, onDismiss }: Props) {
  const [form, setForm] = useState<TunnelForm>(EMPTY_TUNNEL_FORM);
  const [problem, setProblem] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const confirm = useConfirm();
  const set = (patch: Partial<TunnelForm>) => { setForm((f) => ({ ...f, ...patch })); setProblem(null); };
  const remote = form.kind === "remote";

  /** Abrir remoto com destino fora do loopback ou escuta exposta: pergunta antes. */
  const allowed = async (f: Forward): Promise<boolean> => {
    if (!remoteNeedsConfirm(f)) return true;
    const listen = `${listenHost(f)}:${f.bind_port}`;
    return (await confirm({
      tone: "warning",
      title: "Abrir túnel remoto?",
      message: (
        <>
          Enquanto este túnel estiver aberto:
          <ul>
            {remoteReachesNetwork(f) && <li>o servidor passará a alcançar <b>{f.dest_host}:{f.dest_port}</b> a partir deste computador;</li>}
            {remoteBindExposesNetwork(f) && <li>a porta <b>{listen}</b> do servidor ficará aberta a quem chegar nesse endereço, não só ao próprio servidor (se o sshd permitir, com <code>GatewayPorts</code>).</li>}
          </ul>
          Quem usar esse caminho terá acesso pelo servidor.
        </>
      ),
      confirmLabel: "Abrir túnel",
    })).ok;
  };

  const open = async () => {
    const p = tunnelFormProblem(form, takenPorts(forwards, remote));
    setProblem(p);
    if (p) return;
    const f = formToForward(form);
    if (!(await allowed(f))) return;
    onOpen(f);
    setForm({ ...EMPTY_TUNNEL_FORM, kind: form.kind }); // mantém o tipo para abrir vários do mesmo jeito
  };

  return (
    <div className="tunnels-panel" role="dialog" aria-label="Túneis da sessão" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onDismiss(); } }}>
      <div className="tunnels-head">
        <strong>Túneis desta sessão</strong>
        <button type="button" className="tunnels-x" aria-label="Fechar a lista de túneis" onClick={onDismiss}>×</button>
      </div>
      {forwards.length === 0 && <p className="hint">Nenhum túnel aberto nesta sessão.</p>}
      <ul>
        {forwards.map((f, i) => {
          const st = tunnelState(f);
          const alreadySaved = f.adhoc && isSaved(f.forward, saved);
          return (
            <li key={i} data-state={st}>
              <span className="tunnel-dot" aria-hidden="true" />
              <span className="tunnel-desc">
                {describeForward(f.forward)}
                <small>
                  {st === "ok" ? (f.forward.kind === "remote" ? "Escutando no servidor" : "Escutando") : st === "closed" ? (f.forward.kind === "remote" && !f.adhoc ? "Fechado (túnel remoto: abre só quando você pedir)" : "Fechado") : f.error}
                  {f.adhoc ? (alreadySaved ? " · avulso, já salvo na conexão" : " · avulso (só esta sessão)") : ""}
                </small>
              </span>
              {f.adhoc && !alreadySaved && (
                <button type="button" aria-label={`Salvar na conexão o túnel ${describeForward(f.forward)}`} onClick={() => setSaveError(onSave(f.forward))}>Salvar</button>
              )}
              {st === "ok"
                ? <button type="button" aria-label={`Fechar o túnel ${describeForward(f.forward)}`} onClick={() => onClose(i)}>Fechar</button>
                : <button type="button" aria-label={`${f.forward.kind === "remote" ? "Abrir" : "Reabrir"} o túnel ${describeForward(f.forward)}`} onClick={async () => { if (await allowed(f.forward)) onReopen(i); }}>{f.forward.kind === "remote" ? "Abrir" : "Reabrir"}</button>}
            </li>
          );
        })}
      </ul>
      {saveError && <p role="alert" className="error">{saveError}</p>}
      <fieldset className="tunnel-new">
        <legend>Novo túnel (só nesta sessão)</legend>
        <div className="tunnel-new-row">
          <select aria-label="Tipo do novo túnel" value={form.kind} onChange={(e) => set({ kind: e.target.value as TunnelForm["kind"] })}>
            <option value="local">Local</option>
            <option value="dynamic">SOCKS5</option>
            <option value="remote">Remoto</option>
          </select>
          <input aria-label={remote ? "Porta no servidor" : "Porta neste computador"} inputMode="numeric" placeholder={remote ? "Porta no servidor" : "Porta aqui"} value={form.bindPort} onChange={(e) => set({ bindPort: e.target.value })}
            onKeyDown={(e) => { if (e.key === "Enter") void open(); }} />
        </div>
        {remote && (
          <div className="tunnel-new-row">
            <input aria-label="Endereço de escuta no servidor" placeholder="Escuta no servidor (127.0.0.1 ou 0.0.0.0)" value={form.bindHost} onChange={(e) => set({ bindHost: e.target.value })}
              onKeyDown={(e) => { if (e.key === "Enter") void open(); }} />
          </div>
        )}
        {form.kind !== "dynamic" && (
          <div className="tunnel-new-row">
            <input aria-label={remote ? "Destino neste computador" : "Endereço do serviço"} placeholder={remote ? "Destino (como este computador o vê)" : "Serviço (como o servidor o vê)"} value={form.destHost} onChange={(e) => set({ destHost: e.target.value })} />
            <input aria-label={remote ? "Porta do destino" : "Porta do serviço"} inputMode="numeric" placeholder="Porta" className="port" value={form.destPort} onChange={(e) => set({ destPort: e.target.value })}
              onKeyDown={(e) => { if (e.key === "Enter") void open(); }} />
          </div>
        )}
        {remote && <p className="hint fwd-warn" role="note">O servidor passará a alcançar o destino a partir deste computador. Escuta em 0.0.0.0 só vale com GatewayPorts no sshd (senão ele escuta só em localhost).</p>}
        {problem && <p role="alert" className="error">{problem}</p>}
        <button type="button" className="primary" onClick={() => void open()}>Abrir túnel</button>
      </fieldset>
      <p className="hint">Fechar derruba também as conexões em andamento. Os túneis avulsos somem quando a sessão acaba ou reconecta; use <b>Salvar</b> para guardá-los na conexão.</p>
    </div>
  );
}
