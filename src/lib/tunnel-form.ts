import { bindHostOk } from "./inherit";
import type { Forward, ForwardStatus } from "../types";

/** Campos do formulário «Novo túnel» (texto, como digitado). */
export interface TunnelForm {
  kind: "local" | "dynamic" | "remote";
  bindPort: string;
  /** Só remoto: endereço de escuta no servidor (vazio = 127.0.0.1). */
  bindHost: string;
  destHost: string;
  destPort: string;
}

export const EMPTY_TUNNEL_FORM: TunnelForm = { kind: "local", bindPort: "", bindHost: "", destHost: "", destPort: "" };

const portOf = (s: string): number | null => {
  const t = s.trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= 65535 ? n : null;
};

/** Erro do formulário (texto para o usuário) ou null. `taken`: portas já usadas por túneis desta sessão no mesmo lado (veja `takenPorts`). */
export function tunnelFormProblem(f: TunnelForm, taken: number[]): string | null {
  const remote = f.kind === "remote";
  const bind = portOf(f.bindPort);
  if (bind === null) return remote ? "A porta no servidor deve ser um número de 1 a 65535." : "A porta neste computador deve ser um número de 1 a 65535.";
  if (taken.includes(bind)) return remote ? `A porta ${bind} do servidor já é usada por outro túnel remoto desta sessão.` : `A porta ${bind} já é usada por outro túnel desta sessão.`;
  if (remote && !bindHostOk(f.bindHost)) return "O endereço de escuta no servidor é inválido (use um nome ou IP, como 127.0.0.1 ou 0.0.0.0).";
  if (f.kind !== "dynamic") {
    if (!f.destHost.trim()) return remote ? "Informe o endereço do destino, como este computador o enxerga." : "Informe o endereço do serviço, como o servidor o enxerga.";
    if (portOf(f.destPort) === null) return remote ? "A porta do destino deve ser um número de 1 a 65535." : "A porta do serviço deve ser um número de 1 a 65535.";
  }
  return null;
}

/** O túnel que o formulário descreve (chame só depois de `tunnelFormProblem` devolver null). */
export function formToForward(f: TunnelForm): Forward {
  const bind_port = portOf(f.bindPort) ?? 0;
  if (f.kind === "dynamic") return { kind: "dynamic", bind_port };
  const out: Forward = { kind: f.kind, bind_port, dest_host: f.destHost.trim(), dest_port: portOf(f.destPort) ?? 0 };
  if (f.kind === "remote") {
    const h = f.bindHost.trim();
    if (h) out.bind_host = h;
  }
  return out;
}

/**
 * Portas que os túneis abertos ocupam. A porta local (local e SOCKS5) e a do servidor (remoto) são lados diferentes:
 * `remote` escolhe de qual lado listar. Os fechados e os que falharam já liberaram a porta.
 */
export function takenPorts(list: ForwardStatus[], remote = false): number[] {
  return list.filter((s) => !s.closed && !s.error && (s.forward.kind === "remote") === remote).map((s) => s.forward.bind_port);
}

const sameListen = (a: Forward, b: Forward) =>
  a.kind !== "remote" || ((a.bind_host ?? "").trim() || "127.0.0.1") === ((b.bind_host ?? "").trim() || "127.0.0.1");

/** O túnel já está entre os salvos da conexão (mesmo tipo, porta, escuta e destino)? */
export function isSaved(f: Forward, saved: Forward[] | undefined): boolean {
  return (saved ?? []).some((s) =>
    s.kind === f.kind
    && s.bind_port === f.bind_port
    && sameListen(s, f)
    && (f.kind === "dynamic" || (s.dest_host === f.dest_host && s.dest_port === f.dest_port)));
}
