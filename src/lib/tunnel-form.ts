import type { Forward, ForwardStatus } from "../types";

/** Campos do formulário «Novo túnel» (texto, como digitado). */
export interface TunnelForm {
  kind: "local" | "dynamic";
  bindPort: string;
  destHost: string;
  destPort: string;
}

export const EMPTY_TUNNEL_FORM: TunnelForm = { kind: "local", bindPort: "", destHost: "", destPort: "" };

const portOf = (s: string): number | null => {
  const t = s.trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= 65535 ? n : null;
};

/** Erro do formulário (texto para o usuário) ou null. `taken`: portas locais já usadas por túneis desta sessão. */
export function tunnelFormProblem(f: TunnelForm, taken: number[]): string | null {
  const bind = portOf(f.bindPort);
  if (bind === null) return "A porta neste computador deve ser um número de 1 a 65535.";
  if (taken.includes(bind)) return `A porta ${bind} já é usada por outro túnel desta sessão.`;
  if (f.kind === "local") {
    if (!f.destHost.trim()) return "Informe o endereço do serviço, como o servidor o enxerga.";
    if (portOf(f.destPort) === null) return "A porta do serviço deve ser um número de 1 a 65535.";
  }
  return null;
}

/** O túnel que o formulário descreve (chame só depois de `tunnelFormProblem` devolver null). */
export function formToForward(f: TunnelForm): Forward {
  const bind_port = portOf(f.bindPort) ?? 0;
  return f.kind === "dynamic"
    ? { kind: "dynamic", bind_port }
    : { kind: "local", bind_port, dest_host: f.destHost.trim(), dest_port: portOf(f.destPort) ?? 0 };
}

/** Portas locais dos túneis que ainda ocupam a porta (os fechados a liberaram). */
export function takenPorts(list: ForwardStatus[]): number[] {
  return list.filter((s) => !s.closed && !s.error).map((s) => s.forward.bind_port);
}

/** O túnel já está entre os salvos da conexão (mesmo tipo, porta e destino)? */
export function isSaved(f: Forward, saved: Forward[] | undefined): boolean {
  return (saved ?? []).some((s) => s.kind === f.kind && s.bind_port === f.bind_port && (f.kind === "dynamic" || (s.dest_host === f.dest_host && s.dest_port === f.dest_port)));
}
