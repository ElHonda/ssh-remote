import type { Connection } from "../types";

/** "agora", "há 5 min", "ontem", "12/03/2026": quando um comando foi usado pela última vez. */
export function relativeTime(t: number, now: number = Date.now()): string {
  if (!Number.isFinite(t) || t <= 0) return "—";
  const s = Math.max(0, Math.floor((now - t) / 1000));
  if (s < 60) return "agora";
  const m = Math.floor(s / 60);
  if (m < 60) return `há ${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.floor(h / 24);
  if (d === 1) return "ontem";
  if (d < 30) return `há ${d} dias`;
  const date = new Date(t);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(date.getDate())}/${p(date.getMonth() + 1)}/${date.getFullYear()}`;
}

/** Nome de um escopo do histórico: a conexão, ou o aviso de que ela não existe mais. */
export function scopeName(scope: string, connections: readonly Pick<Connection, "id" | "name">[]): string {
  return connections.find((c) => c.id === scope)?.name ?? "(conexão removida)";
}

/** Chave estável de uma linha (conexão + comando). */
export const rowKey = (scope: string, command: string): string => `${scope}\u0000${command}`;

/** Nome sugerido para um snippet criado a partir de um comando: o próprio comando, encurtado. */
export function snippetNameFor(command: string, max = 60): string {
  const t = command.trim().replace(/\s+/g, " ");
  const chars = [...t];
  return chars.length <= max ? t : `${chars.slice(0, max - 1).join("")}…`;
}
